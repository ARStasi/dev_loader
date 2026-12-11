use crate::models::{LogLine, ProcessLogEvent, ProcessStateSnapshot, ProcessStatus, ProjectAction};
use crate::ports::detect_port_conflict_in_log;
use regex::Regex;
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

const MAX_LOG_LINES: usize = 2000;

pub fn process_key(project_path: &str, action_id: &str) -> String {
    format!("{project_path}::{action_id}")
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

struct ManagedProcess {
    snapshot: ProcessStateSnapshot,
    logs: VecDeque<LogLine>,
    next_seq: u64,
    child: Option<Arc<Mutex<Child>>>,
    stop_requested: bool,
}

#[derive(Clone, Default)]
pub struct ProcessManager {
    inner: Arc<Mutex<HashMap<String, ManagedProcess>>>,
}

impl ProcessManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn list_snapshots(&self) -> Vec<ProcessStateSnapshot> {
        let guard = self.inner.lock().unwrap();
        let mut items: Vec<ProcessStateSnapshot> =
            guard.values().map(|p| p.snapshot.clone()).collect();
        items.sort_by(|a, b| b.started_at.cmp(&a.started_at));
        items
    }

    pub fn get_logs(&self, key: &str) -> Vec<LogLine> {
        let guard = self.inner.lock().unwrap();
        guard
            .get(key)
            .map(|p| p.logs.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn clear_logs(&self, key: &str) {
        let mut guard = self.inner.lock().unwrap();
        if let Some(proc) = guard.get_mut(key) {
            proc.logs.clear();
        }
    }

    pub fn running_count(&self) -> usize {
        let guard = self.inner.lock().unwrap();
        guard
            .values()
            .filter(|p| p.snapshot.status == ProcessStatus::Running)
            .count()
    }

    pub fn start_action(
        &self,
        app: &AppHandle,
        project_path: &str,
        project_name: &str,
        action: &ProjectAction,
    ) -> Result<ProcessStateSnapshot, String> {
        let key = process_key(project_path, &action.id);

        // Stop any existing running instance for the same key
        if self.is_running(&key) {
            self.stop_process(app, &key)?;
        }

        let working_dir = match &action.cwd {
            Some(rel) if !rel.trim().is_empty() && rel != "." => {
                let p = PathBuf::from(rel);
                if p.is_absolute() {
                    p
                } else {
                    PathBuf::from(project_path).join(p)
                }
            }
            _ => PathBuf::from(project_path),
        };

        if !working_dir.exists() {
            return Err(format!(
                "Working directory does not exist: {}",
                working_dir.display()
            ));
        }

        let mut cmd = build_platform_command(&action.resolved_command);
        cmd.current_dir(&working_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        // Inject custom environment variables from devhelper.toml
        for (k, v) in &action.env {
            cmd.env(k, v);
        }

        // Enable colored output for common CLIs
        cmd.env("FORCE_COLOR", "1");
        cmd.env("CLICOLOR_FORCE", "1");

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to launch command '{}': {e}", action.resolved_command))?;

        let pid = child.id();
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let child_arc = Arc::new(Mutex::new(child));

        let mut initial_urls = Vec::new();
        if let Some(url) = &action.url {
            if !url.trim().is_empty() {
                initial_urls.push(url.clone());
            }
        }

        let started_at = now_millis();
        let snapshot = ProcessStateSnapshot {
            key: key.clone(),
            project_path: project_path.to_string(),
            project_name: project_name.to_string(),
            action_id: action.id.clone(),
            action_name: action.name.clone(),
            command: action.resolved_command.clone(),
            status: ProcessStatus::Running,
            pid: Some(pid),
            exit_code: None,
            started_at,
            ended_at: None,
            detected_urls: initial_urls,
            port_conflict: None,
        };

        let start_line = LogLine {
            seq: 1,
            timestamp: started_at,
            stream: "system".to_string(),
            text: format!(
                "▶ Running `{}` in {}",
                action.resolved_command,
                working_dir.display()
            ),
        };

        {
            let mut guard = self.inner.lock().unwrap();
            let mut logs = VecDeque::with_capacity(256);
            logs.push_back(start_line.clone());
            guard.insert(
                key.clone(),
                ManagedProcess {
                    snapshot: snapshot.clone(),
                    logs,
                    next_seq: 2,
                    child: Some(child_arc.clone()),
                    stop_requested: false,
                },
            );
        }

        let _ = app.emit("process-status", &snapshot);
        let _ = app.emit(
            "process-log",
            &ProcessLogEvent {
                key: key.clone(),
                line: start_line,
                detected_url: None,
                port_conflict: None,
            },
        );

        let url_regex =
            Regex::new(r"https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d+(?:/[^\s\x1b\)\]\x22']*)?")
                .ok();

        if let Some(out) = stdout {
            self.spawn_log_reader(
                app.clone(),
                key.clone(),
                "stdout".to_string(),
                out,
                url_regex.clone(),
            );
        }
        if let Some(err) = stderr {
            self.spawn_log_reader(
                app.clone(),
                key.clone(),
                "stderr".to_string(),
                err,
                url_regex,
            );
        }

        // Monitor exit on a background thread
        let manager = self.clone();
        let app_clone = app.clone();
        let key_clone = key.clone();
        thread::spawn(move || {
            let exit_status = loop {
                let maybe_exit = {
                    let mut child_guard = child_arc.lock().unwrap();
                    child_guard.try_wait()
                };
                match maybe_exit {
                    Ok(Some(status)) => break Ok(status),
                    Ok(None) => thread::sleep(Duration::from_millis(120)),
                    Err(e) => break Err(e),
                }
            };

            let (updated_snapshot, end_line) = {
                let mut guard = manager.inner.lock().unwrap();
                let Some(proc) = guard.get_mut(&key_clone) else {
                    return;
                };

                // Ignore if a newer run already replaced this process entry
                let same_pid = proc.snapshot.pid == Some(pid);
                if !same_pid {
                    return;
                }

                let ended = now_millis();
                proc.snapshot.ended_at = Some(ended);
                proc.child = None;

                let (status, code, msg) = match exit_status {
                    Ok(es) => {
                        let code = es.code();
                        if proc.stop_requested {
                            (
                                ProcessStatus::Stopped,
                                code,
                                "■ Process stopped by user".to_string(),
                            )
                        } else if es.success() {
                            (
                                ProcessStatus::Exited,
                                code,
                                "✓ Process exited cleanly (code 0)".to_string(),
                            )
                        } else {
                            (
                                ProcessStatus::Failed,
                                code,
                                format!(
                                    "✕ Process exited with code {}",
                                    code.map(|c| c.to_string())
                                        .unwrap_or_else(|| "signal".to_string())
                                ),
                            )
                        }
                    }
                    Err(e) => (
                        ProcessStatus::Failed,
                        None,
                        format!("✕ Process wait error: {e}"),
                    ),
                };

                proc.snapshot.status = status;
                proc.snapshot.exit_code = code;

                let seq = proc.next_seq;
                proc.next_seq += 1;
                let line = LogLine {
                    seq,
                    timestamp: ended,
                    stream: "system".to_string(),
                    text: msg,
                };
                if proc.logs.len() >= MAX_LOG_LINES {
                    proc.logs.pop_front();
                }
                proc.logs.push_back(line.clone());

                (proc.snapshot.clone(), line)
            };

            let _ = app_clone.emit(
                "process-log",
                &ProcessLogEvent {
                    key: key_clone.clone(),
                    line: end_line,
                    detected_url: None,
                    port_conflict: None,
                },
            );
            let _ = app_clone.emit("process-status", &updated_snapshot);
            crate::tray::refresh_tray_menu(&app_clone);
        });

        crate::tray::refresh_tray_menu(app);
        Ok(snapshot)
    }

    pub fn is_running(&self, key: &str) -> bool {
        let guard = self.inner.lock().unwrap();
        guard
            .get(key)
            .map(|p| p.snapshot.status == ProcessStatus::Running)
            .unwrap_or(false)
    }

    pub fn stop_process(&self, app: &AppHandle, key: &str) -> Result<(), String> {
        let pid_to_kill = {
            let mut guard = self.inner.lock().unwrap();
            let Some(proc) = guard.get_mut(key) else {
                return Ok(());
            };
            proc.stop_requested = true;
            if proc.snapshot.status != ProcessStatus::Running {
                return Ok(());
            }
            proc.snapshot.pid
        };

        if let Some(pid) = pid_to_kill {
            terminate_process_tree(pid);
        }

        // Wait briefly for clean exit
        for _ in 0..15 {
            if !self.is_running(key) {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }

        // Force update status if process didn't report immediately
        let maybe_snapshot = {
            let mut guard = self.inner.lock().unwrap();
            if let Some(proc) = guard.get_mut(key) {
                if proc.snapshot.status == ProcessStatus::Running {
                    if let Some(pid) = proc.snapshot.pid {
                        force_kill_process_tree(pid);
                    }
                    proc.snapshot.status = ProcessStatus::Stopped;
                    proc.snapshot.ended_at = Some(now_millis());
                    proc.child = None;
                    Some(proc.snapshot.clone())
                } else {
                    None
                }
            } else {
                None
            }
        };

        if let Some(snap) = maybe_snapshot {
            let _ = app.emit("process-status", &snap);
        }

        crate::tray::refresh_tray_menu(app);
        Ok(())
    }

    pub fn stop_all(&self, app: &AppHandle) {
        let running_keys: Vec<String> = {
            let guard = self.inner.lock().unwrap();
            guard
                .iter()
                .filter(|(_, p)| p.snapshot.status == ProcessStatus::Running)
                .map(|(k, _)| k.clone())
                .collect()
        };

        for key in running_keys {
            let _ = self.stop_process(app, &key);
        }
    }

    fn spawn_log_reader<R: std::io::Read + Send + 'static>(
        &self,
        app: AppHandle,
        key: String,
        stream: String,
        reader: R,
        url_regex: Option<Regex>,
    ) {
        let manager = self.clone();
        thread::spawn(move || {
            let buf_reader = BufReader::new(reader);
            for line_res in buf_reader.lines() {
                let Ok(text) = line_res else {
                    break;
                };

                let clean = strip_ansi_simple(&text);
                let found_url = url_regex.as_ref().and_then(|re| {
                    re.find(&clean).map(|m| {
                        m.as_str()
                            .replace("0.0.0.0", "localhost")
                            .replace("[::1]", "localhost")
                    })
                });
                let found_conflict = detect_port_conflict_in_log(&clean);

                let (log_line, new_url_discovered, new_conflict, updated_snapshot_for_conflict) = {
                    let mut guard = manager.inner.lock().unwrap();
                    let Some(proc) = guard.get_mut(&key) else {
                        break;
                    };

                    let seq = proc.next_seq;
                    proc.next_seq += 1;
                    let line = LogLine {
                        seq,
                        timestamp: now_millis(),
                        stream: stream.clone(),
                        text,
                    };
                    if proc.logs.len() >= MAX_LOG_LINES {
                        proc.logs.pop_front();
                    }
                    proc.logs.push_back(line.clone());

                    let added_url = if let Some(ref url) = found_url {
                        if !proc.snapshot.detected_urls.contains(url) {
                            proc.snapshot.detected_urls.push(url.clone());
                            Some(url.clone())
                        } else {
                            None
                        }
                    } else {
                        None
                    };

                    let (added_conflict, snap_update) = if let Some(conflict) = found_conflict {
                        // Prefer a conflict that includes a parsed port over an earlier port-less one
                        let should_update = match &proc.snapshot.port_conflict {
                            None => true,
                            Some(prev) => prev.port.is_none() && conflict.port.is_some(),
                        };
                        if should_update {
                            proc.snapshot.port_conflict = Some(conflict.clone());
                            (Some(conflict), Some(proc.snapshot.clone()))
                        } else {
                            (None, None)
                        }
                    } else {
                        (None, None)
                    };

                    (line, added_url, added_conflict, snap_update)
                };

                let _ = app.emit(
                    "process-log",
                    &ProcessLogEvent {
                        key: key.clone(),
                        line: log_line,
                        detected_url: new_url_discovered,
                        port_conflict: new_conflict,
                    },
                );
                if let Some(snap) = updated_snapshot_for_conflict {
                    let _ = app.emit("process-status", &snap);
                }
            }
        });
    }
}

fn strip_ansi_simple(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            for next in chars.by_ref() {
                if ('@'..='~').contains(&next) {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

#[cfg(unix)]
fn build_platform_command(command_str: &str) -> Command {
    use std::os::unix::process::CommandExt;

    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
    let mut cmd = Command::new(shell);
    // Login shell (-l) ensures Homebrew, nvm, cargo, uv, go, pyenv PATHs are loaded
    // even when DevHelper is launched from Finder/Applications!
    cmd.arg("-l").arg("-c").arg(command_str);
    cmd.process_group(0);
    cmd
}

#[cfg(windows)]
fn build_platform_command(command_str: &str) -> Command {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let mut cmd = Command::new("cmd");
    cmd.raw_arg(format!("/C {command_str}"));
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[cfg(unix)]
fn terminate_process_tree(pid: u32) {
    unsafe {
        // Send SIGTERM to the entire process group (-pgid)
        libc::kill(-(pid as i32), libc::SIGTERM);
    }
}

#[cfg(unix)]
fn force_kill_process_tree(pid: u32) {
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
    }
}

#[cfg(windows)]
fn terminate_process_tree(pid: u32) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let _ = Command::new("taskkill")
        .args(["/T", "/PID", &pid.to_string()])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}

#[cfg(windows)]
fn force_kill_process_tree(pid: u32) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let _ = Command::new("taskkill")
        .args(["/F", "/T", "/PID", &pid.to_string()])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}
