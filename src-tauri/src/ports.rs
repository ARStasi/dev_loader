use crate::models::{
    ActionKind, ConflictSeverity, DetectedPortConflict, ListeningPort, PortConflict,
    PortConflictKind, PortOwnerRef, PortStatusReport, ProcessStateSnapshot, ProcessStatus,
    ProjectInfo,
};
use crate::runner::process_key;
use regex::Regex;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn is_valid_local_port(port: u32) -> Option<u16> {
    if (1..=65535).contains(&port) {
        Some(port as u16)
    } else {
        None
    }
}

pub fn extract_port_from_url(url: &str) -> Option<u16> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{1,5})(?:[/?#]|$)")
            .expect("valid url port regex")
    });
    re.captures(url)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<u32>().ok())
        .and_then(is_valid_local_port)
}

pub fn extract_ports_from_command(text: &str) -> Vec<u16> {
    static URL_RE: OnceLock<Regex> = OnceLock::new();
    static FLAG_RE: OnceLock<Regex> = OnceLock::new();
    static ENV_RE: OnceLock<Regex> = OnceLock::new();
    static HOSTPORT_RE: OnceLock<Regex> = OnceLock::new();
    static RUNSERVER_RE: OnceLock<Regex> = OnceLock::new();

    let url_re = URL_RE.get_or_init(|| {
        Regex::new(r"https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{1,5})\b")
            .expect("valid url regex")
    });
    let flag_re = FLAG_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:^|\s)(?:--port|-p)(?:=|\s+)(\d{2,5})(?:\s|$|['\x22;])")
            .expect("valid port flag regex")
    });
    let env_re = ENV_RE.get_or_init(|| {
        Regex::new(
            r"(?:^|\s)(?:PORT|APP_PORT|SERVER_PORT|VITE_PORT|HTTP_PORT|API_PORT)=(\d{2,5})\b",
        )
        .expect("valid env port regex")
    });
    let hostport_re = HOSTPORT_RE.get_or_init(|| {
        Regex::new(r"(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})\b")
            .expect("valid hostport regex")
    });
    let runserver_re = RUNSERVER_RE.get_or_init(|| {
        Regex::new(r"runserver\s+(?:(?:\d+\.\d+\.\d+\.\d+|localhost):)?(\d{2,5})\b")
            .expect("valid runserver regex")
    });

    let mut ports = BTreeSet::new();
    for re in [url_re, flag_re, env_re, hostport_re, runserver_re] {
        for caps in re.captures_iter(text) {
            if let Some(m) = caps.get(1) {
                if let Ok(p) = m.as_str().parse::<u32>() {
                    if let Some(valid) = is_valid_local_port(p) {
                        ports.insert(valid);
                    }
                }
            }
        }
    }

    ports.into_iter().collect()
}

pub fn extract_ports_from_action(
    url: Option<&str>,
    env: &HashMap<String, String>,
    resolved_command: &str,
    description: Option<&str>,
    kind: &ActionKind,
    explicit_ports: &[u16],
) -> Vec<u16> {
    let mut ports = BTreeSet::new();

    for &p in explicit_ports {
        if p > 0 {
            ports.insert(p);
        }
    }

    if let Some(u) = url {
        if let Some(p) = extract_port_from_url(u) {
            ports.insert(p);
        }
    }

    const PORT_ENV_KEYS: &[&str] = &[
        "PORT",
        "APP_PORT",
        "SERVER_PORT",
        "VITE_PORT",
        "HTTP_PORT",
        "API_PORT",
    ];
    for (k, v) in env {
        if PORT_ENV_KEYS.contains(&k.to_uppercase().as_str()) {
            if let Ok(p) = v.trim().parse::<u32>() {
                if let Some(valid) = is_valid_local_port(p) {
                    ports.insert(valid);
                }
            }
        }
    }

    // For dev/tool actions (or if explicit flags appear), extract ports from command
    if matches!(kind, ActionKind::Dev | ActionKind::Tool) {
        for p in extract_ports_from_command(resolved_command) {
            ports.insert(p);
        }
        if let Some(desc) = description {
            for p in extract_ports_from_command(desc) {
                ports.insert(p);
            }
        }
    }

    ports.into_iter().collect()
}

/// Inspects `vite.config.{ts,js,mjs,cjs}` for an explicit `server: { port: N }` setting.
pub fn detect_vite_config_port(dir: &Path) -> Option<u16> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?s)\bserver\s*:\s*\{[^{}]*?\bport\s*:\s*(\d{2,5})\b")
            .expect("valid vite port regex")
    });

    for filename in [
        "vite.config.ts",
        "vite.config.js",
        "vite.config.mjs",
        "vite.config.cjs",
    ] {
        let path = dir.join(filename);
        if let Ok(content) = fs::read_to_string(&path) {
            if let Some(caps) = re.captures(&content) {
                if let Some(p) = caps
                    .get(1)
                    .and_then(|m| m.as_str().parse::<u32>().ok())
                    .and_then(is_valid_local_port)
                {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// Inspects `src-tauri/tauri.conf.json` for `build.devUrl`.
pub fn detect_tauri_dev_url(dir: &Path) -> Option<String> {
    let path = dir.join("src-tauri").join("tauri.conf.json");
    let raw = fs::read_to_string(&path).ok()?;
    let json = serde_json::from_str::<serde_json::Value>(&raw).ok()?;
    json.get("build")
        .and_then(|b| b.get("devUrl"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Inspects Docker Compose files for published host ports like `"5432:5432"` or `"127.0.0.1:8080:80"`.
pub fn detect_docker_compose_ports(dir: &Path) -> Vec<u16> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r#"^\s*-\s*['"]?(?:(?:127\.0\.0\.1|0\.0\.0\.0|localhost):)?(\d{2,5}):\d{2,5}(?:/(?:tcp|udp))?['"]?\s*$"#)
            .expect("valid compose port regex")
    });

    let mut ports = BTreeSet::new();
    for filename in [
        "docker-compose.yml",
        "docker-compose.yaml",
        "compose.yml",
        "compose.yaml",
    ] {
        let path = dir.join(filename);
        if let Ok(content) = fs::read_to_string(&path) {
            let mut in_ports = false;
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }
                if trimmed == "ports:" {
                    in_ports = true;
                    continue;
                }
                if in_ports {
                    if let Some(caps) = re.captures(line) {
                        if let Some(p) = caps
                            .get(1)
                            .and_then(|m| m.as_str().parse::<u32>().ok())
                            .and_then(is_valid_local_port)
                        {
                            ports.insert(p);
                        }
                    } else if !trimmed.starts_with('-') {
                        in_ports = false;
                    }
                }
            }
            break;
        }
    }
    ports.into_iter().collect()
}

/// Detects runtime port conflict errors from a clean (ANSI-stripped) log line.
pub fn detect_port_conflict_in_log(clean_line: &str) -> Option<DetectedPortConflict> {
    let lower = clean_line.to_lowercase();

    let is_conflict = lower.contains("eaddrinuse")
        || lower.contains("address already in use")
        || lower.contains("os error 48")
        || lower.contains("os error 98")
        || lower.contains("os error 10048")
        || lower.contains("errno 48")
        || lower.contains("errno 98")
        || lower.contains("errno 10048")
        || lower.contains("only one usage of each socket address")
        || (lower.contains("port")
            && (lower.contains("already in use")
                || lower.contains("is in use")
                || lower.contains("is already allocated")
                || lower.contains("already taken")
                || lower.contains("is busy")));

    if !is_conflict {
        return None;
    }

    static PORT_PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();
    let patterns = PORT_PATTERNS.get_or_init(|| {
        vec![
            Regex::new(r"(?i)\bport\s+[:#]?(\d{2,5})\b").expect("valid port num regex"),
            Regex::new(r"(?i):::(\d{2,5})\b").expect("valid ipv6 wildcard port regex"),
            Regex::new(r"(?i)(?:127\.0\.0\.1|0\.0\.0\.0|localhost|\[::1\]|\[::\]|\*):(\d{2,5})\b")
                .expect("valid host:port regex"),
            Regex::new(r"(?i)\b(?:tcp\d?|udp\d?|listen|bind)\s+[^:\s]*:(\d{2,5})\b")
                .expect("valid go listen port regex"),
            Regex::new(r"(?i)address\s+already\s+in\s+use[^0-9]*:(\d{2,5})\b")
                .expect("valid addr in use port regex"),
        ]
    });

    let mut extracted_port = None;
    for re in patterns {
        if let Some(caps) = re.captures(clean_line) {
            if let Some(p) = caps
                .get(1)
                .and_then(|m| m.as_str().parse::<u32>().ok())
                .and_then(is_valid_local_port)
            {
                extracted_port = Some(p);
                break;
            }
        }
    }

    let trimmed = clean_line.trim();
    let message = if trimmed.len() > 240 {
        format!("{}…", &trimmed[..240])
    } else {
        trimmed.to_string()
    };

    Some(DetectedPortConflict {
        port: extracted_port,
        message,
        detected_at: now_millis(),
    })
}

#[derive(Debug, Clone)]
struct RawListener {
    port: u16,
    address: String,
    pid: u32,
    process_name: String,
    command_line: Option<String>,
}

#[derive(Debug, Clone, Copy)]
struct ProcTreeEntry {
    ppid: u32,
    pgid: u32,
}

/// Returns all currently listening TCP ports on this machine, mapped to DevHelper managed processes when applicable.
pub fn scan_listening_ports(snapshots: &[ProcessStateSnapshot]) -> Vec<ListeningPort> {
    let raw = collect_os_listeners();
    let proc_tree = collect_proc_tree();
    map_listeners_to_managed(raw, &proc_tree, snapshots)
}

fn map_listeners_to_managed(
    raw_listeners: Vec<RawListener>,
    proc_tree: &HashMap<u32, ProcTreeEntry>,
    snapshots: &[ProcessStateSnapshot],
) -> Vec<ListeningPort> {
    let running: Vec<&ProcessStateSnapshot> = snapshots
        .iter()
        .filter(|s| s.status == ProcessStatus::Running)
        .collect();

    // Map managed root PID -> snapshot
    let mut managed_by_pid: HashMap<u32, &ProcessStateSnapshot> = HashMap::new();
    for snap in &running {
        if let Some(pid) = snap.pid {
            managed_by_pid.insert(pid, *snap);
        }
    }

    // Deduplicate by (pid, port) preferring localhost/127.0.0.1 over wildcard if both exist
    let mut dedup: HashMap<(u32, u16), RawListener> = HashMap::new();
    for item in raw_listeners {
        let key = (item.pid, item.port);
        dedup
            .entry(key)
            .and_modify(|existing| {
                if existing.address == "*" && item.address != "*" {
                    existing.address = item.address.clone();
                }
                if existing.command_line.is_none() && item.command_line.is_some() {
                    existing.command_line = item.command_line.clone();
                }
            })
            .or_insert(item);
    }

    let mut result: Vec<ListeningPort> = dedup
        .into_values()
        .map(|item| {
            let matched = find_managed_owner(item.pid, item.port, proc_tree, &managed_by_pid, &running);
            ListeningPort {
                port: item.port,
                address: item.address,
                pid: item.pid,
                process_name: item.process_name,
                command_line: item.command_line,
                managed_process_key: matched.map(|s| s.key.clone()),
                managed_project_path: matched.map(|s| s.project_path.clone()),
                managed_project_name: matched.map(|s| s.project_name.clone()),
                managed_action_name: matched.map(|s| s.action_name.clone()),
            }
        })
        .collect();

    result.sort_by(|a, b| a.port.cmp(&b.port).then_with(|| a.pid.cmp(&b.pid)));
    result
}

fn find_managed_owner<'a>(
    pid: u32,
    port: u16,
    proc_tree: &HashMap<u32, ProcTreeEntry>,
    managed_by_pid: &HashMap<u32, &'a ProcessStateSnapshot>,
    running: &[&'a ProcessStateSnapshot],
) -> Option<&'a ProcessStateSnapshot> {
    // 1. Direct PID match
    if let Some(snap) = managed_by_pid.get(&pid) {
        return Some(*snap);
    }

    // 2. Process group (PGID) match (on Unix, runner.rs sets process_group(0) so pgid == root pid)
    if let Some(entry) = proc_tree.get(&pid) {
        if entry.pgid > 0 {
            if let Some(snap) = managed_by_pid.get(&entry.pgid) {
                return Some(*snap);
            }
        }
    }

    // 3. Walk parent PID chain up to 16 levels
    let mut cur = pid;
    let mut visited = HashSet::new();
    for _ in 0..16 {
        if !visited.insert(cur) {
            break;
        }
        let Some(entry) = proc_tree.get(&cur) else {
            break;
        };
        if entry.ppid == 0 || entry.ppid == cur {
            break;
        }
        if let Some(snap) = managed_by_pid.get(&entry.ppid) {
            return Some(*snap);
        }
        if entry.pgid > 0 {
            if let Some(snap) = managed_by_pid.get(&entry.pgid) {
                return Some(*snap);
            }
        }
        cur = entry.ppid;
    }

    // 4. Fallback: if a running DevHelper process explicitly detected a localhost URL with this exact port
    // (useful on Windows where parent PID lookup might be incomplete if a launcher detached)
    let url_matches: Vec<&ProcessStateSnapshot> = running
        .iter()
        .copied()
        .filter(|s| {
            s.port_conflict.is_none()
                && s.detected_urls
                    .iter()
                    .any(|u| extract_port_from_url(u) == Some(port))
        })
        .collect();
    if url_matches.len() == 1 {
        return Some(url_matches[0]);
    }

    None
}

/// Analyzes active OS ports, running DevHelper processes, and project configurations to report all port conflicts.
pub fn analyze_port_status(
    projects: &[ProjectInfo],
    snapshots: &[ProcessStateSnapshot],
) -> PortStatusReport {
    let listening_ports = scan_listening_ports(snapshots);
    analyze_port_status_with_listeners(projects, snapshots, listening_ports)
}

pub fn analyze_port_status_with_listeners(
    projects: &[ProjectInfo],
    snapshots: &[ProcessStateSnapshot],
    listening_ports: Vec<ListeningPort>,
) -> PortStatusReport {
    let mut conflicts: Vec<PortConflict> = Vec::new();
    let mut seen_conflict_ids: HashSet<String> = HashSet::new();

    let snapshot_by_key: HashMap<&str, &ProcessStateSnapshot> =
        snapshots.iter().map(|s| (s.key.as_str(), s)).collect();

    // Index listeners by port
    let mut listeners_by_port: HashMap<u16, Vec<&ListeningPort>> = HashMap::new();
    for lp in &listening_ports {
        listeners_by_port.entry(lp.port).or_default().push(lp);
    }

    // 1. Runtime bind errors captured from live process logs (highest urgency)
    for snap in snapshots {
        if !matches!(snap.status, ProcessStatus::Running | ProcessStatus::Failed) {
            continue;
        }
        let Some(ref runtime_err) = snap.port_conflict else {
            continue;
        };

        // Find port from runtime error, or fall back to the action's first configured port
        let conflict_port = runtime_err.port.or_else(|| {
            projects
                .iter()
                .find(|p| p.path == snap.project_path)
                .and_then(|p| p.actions.iter().find(|a| a.id == snap.action_id))
                .and_then(|a| a.ports.first().copied())
        });

        let blocker = conflict_port.and_then(|p| {
            listeners_by_port.get(&p).and_then(|list| {
                list.iter()
                    .copied()
                    .find(|lp| lp.managed_process_key.as_deref() != Some(snap.key.as_str()))
            })
        });

        let summary = match (conflict_port, blocker) {
            (Some(p), Some(b)) if b.managed_process_key.is_some() => format!(
                "Port :{p} conflict — already held by {} ({})",
                b.managed_project_name.as_deref().unwrap_or("another app"),
                b.managed_action_name.as_deref().unwrap_or("running")
            ),
            (Some(p), Some(b)) => format!(
                "Port :{p} conflict — already held by {} (PID {})",
                b.process_name, b.pid
            ),
            (Some(p), None) => format!("Port :{p} is already in use"),
            (None, _) => "Port binding conflict detected in process output".to_string(),
        };

        let id = format!(
            "runtime::{}::{}",
            snap.key,
            conflict_port
                .map(|p| p.to_string())
                .unwrap_or_else(|| "unknown".to_string())
        );

        if seen_conflict_ids.insert(id.clone()) {
            conflicts.push(PortConflict {
                id,
                port: conflict_port,
                kind: PortConflictKind::RuntimeBindError,
                severity: ConflictSeverity::Error,
                project_path: snap.project_path.clone(),
                project_name: snap.project_name.clone(),
                action_id: snap.action_id.clone(),
                action_name: snap.action_name.clone(),
                process_key: snap.key.clone(),
                summary,
                blocker_pid: blocker.map(|b| b.pid),
                blocker_name: blocker.map(|b| b.process_name.clone()),
                blocker_command: blocker.and_then(|b| b.command_line.clone()),
                blocker_process_key: blocker.and_then(|b| b.managed_process_key.clone()),
                blocker_project_path: blocker.and_then(|b| b.managed_project_path.clone()),
                blocker_project_name: blocker.and_then(|b| b.managed_project_name.clone()),
                blocker_action_name: blocker.and_then(|b| b.managed_action_name.clone()),
                shared_with: Vec::new(),
                error_line: Some(runtime_err.message.clone()),
            });
        }
    }

    // 2. Check every project action's expected ports against live OS listeners
    let mut configured_owners_by_port: HashMap<u16, Vec<PortOwnerRef>> = HashMap::new();

    for project in projects {
        for action in &project.actions {
            let key = process_key(&project.path, &action.id);
            let snap = snapshot_by_key.get(key.as_str()).copied();
            let is_running = snap.map(|s| s.status == ProcessStatus::Running).unwrap_or(false);

            let mut expected_ports: BTreeSet<u16> = action.ports.iter().copied().collect();
            if let Some(u) = action.url.as_deref() {
                if let Some(p) = extract_port_from_url(u) {
                    expected_ports.insert(p);
                }
            }

            // Also include any runtime-detected URL ports if running
            let mut self_bound_ports: HashSet<u16> = HashSet::new();
            if is_running {
                for lp in &listening_ports {
                    if lp.managed_process_key.as_deref() == Some(key.as_str()) {
                        self_bound_ports.insert(lp.port);
                    }
                }
                if let Some(s) = snap {
                    for u in &s.detected_urls {
                        if let Some(p) = extract_port_from_url(u) {
                            self_bound_ports.insert(p);
                        }
                    }
                }
            }

            for port in expected_ports {
                configured_owners_by_port
                    .entry(port)
                    .or_default()
                    .push(PortOwnerRef {
                        project_path: project.path.clone(),
                        project_name: project.name.clone(),
                        action_id: action.id.clone(),
                        action_name: action.name.clone(),
                        process_key: key.clone(),
                    });

                // Skip if this action itself owns this port right now
                if self_bound_ports.contains(&port) {
                    continue;
                }

                // Skip if a RuntimeBindError was already emitted for this exact (key, port)
                let runtime_id = format!("runtime::{key}::{port}");
                if seen_conflict_ids.contains(&runtime_id) {
                    continue;
                }

                let Some(listeners) = listeners_by_port.get(&port) else {
                    continue;
                };

                // Find first listener NOT owned by this action
                let Some(blocker) = listeners
                    .iter()
                    .copied()
                    .find(|lp| lp.managed_process_key.as_deref() != Some(key.as_str()))
                else {
                    continue;
                };

                let is_managed_blocker = blocker.managed_process_key.is_some();
                let kind = if is_managed_blocker {
                    PortConflictKind::OccupiedByApp
                } else {
                    PortConflictKind::OccupiedByExternal
                };

                let severity = if is_running {
                    ConflictSeverity::Error
                } else {
                    ConflictSeverity::Warning
                };

                let summary = if is_managed_blocker {
                    format!(
                        "Port :{port} is in use by {} ({})",
                        blocker
                            .managed_project_name
                            .as_deref()
                            .unwrap_or("another app"),
                        blocker.managed_action_name.as_deref().unwrap_or("running")
                    )
                } else {
                    format!(
                        "Port :{port} is in use by {} (PID {})",
                        blocker.process_name, blocker.pid
                    )
                };

                let id = format!("occupied::{key}::{port}");
                if seen_conflict_ids.insert(id.clone()) {
                    conflicts.push(PortConflict {
                        id,
                        port: Some(port),
                        kind,
                        severity,
                        project_path: project.path.clone(),
                        project_name: project.name.clone(),
                        action_id: action.id.clone(),
                        action_name: action.name.clone(),
                        process_key: key.clone(),
                        summary,
                        blocker_pid: Some(blocker.pid),
                        blocker_name: Some(blocker.process_name.clone()),
                        blocker_command: blocker.command_line.clone(),
                        blocker_process_key: blocker.managed_process_key.clone(),
                        blocker_project_path: blocker.managed_project_path.clone(),
                        blocker_project_name: blocker.managed_project_name.clone(),
                        blocker_action_name: blocker.managed_action_name.clone(),
                        shared_with: Vec::new(),
                        error_line: None,
                    });
                }
            }
        }
    }

    // 3. Shared configured ports across distinct projects (informational callout)
    for (port, owners) in configured_owners_by_port {
        let distinct_projects: HashSet<&str> =
            owners.iter().map(|o| o.project_path.as_str()).collect();
        if distinct_projects.len() < 2 {
            continue;
        }

        for owner in &owners {
            let others: Vec<PortOwnerRef> = owners
                .iter()
                .filter(|other| other.project_path != owner.project_path)
                .cloned()
                .collect();

            if others.is_empty() {
                continue;
            }

            let other_names: Vec<String> = {
                let mut seen = HashSet::new();
                others
                    .iter()
                    .filter(|o| seen.insert(o.project_name.clone()))
                    .map(|o| o.project_name.clone())
                    .collect()
            };

            let summary = if other_names.len() == 1 {
                format!("Port :{port} is also configured by {}", other_names[0])
            } else {
                format!(
                    "Port :{port} is also configured by {} and {} other app(s)",
                    other_names[0],
                    other_names.len() - 1
                )
            };

            let id = format!("shared::{}::{port}", owner.process_key);
            if seen_conflict_ids.insert(id.clone()) {
                conflicts.push(PortConflict {
                    id,
                    port: Some(port),
                    kind: PortConflictKind::SharedConfig,
                    severity: ConflictSeverity::Info,
                    project_path: owner.project_path.clone(),
                    project_name: owner.project_name.clone(),
                    action_id: owner.action_id.clone(),
                    action_name: owner.action_name.clone(),
                    process_key: owner.process_key.clone(),
                    summary,
                    blocker_pid: None,
                    blocker_name: None,
                    blocker_command: None,
                    blocker_process_key: None,
                    blocker_project_path: None,
                    blocker_project_name: None,
                    blocker_action_name: None,
                    shared_with: others,
                    error_line: None,
                });
            }
        }
    }

    // Sort: Error -> Warning -> Info, then port ascending, then project name
    conflicts.sort_by(|a, b| {
        severity_rank(&a.severity)
            .cmp(&severity_rank(&b.severity))
            .then_with(|| a.port.unwrap_or(u16::MAX).cmp(&b.port.unwrap_or(u16::MAX)))
            .then_with(|| a.project_name.to_lowercase().cmp(&b.project_name.to_lowercase()))
    });

    PortStatusReport {
        listening_ports,
        conflicts,
        scanned_at: now_millis(),
    }
}

fn severity_rank(s: &ConflictSeverity) -> u8 {
    match s {
        ConflictSeverity::Error => 0,
        ConflictSeverity::Warning => 1,
        ConflictSeverity::Info => 2,
    }
}

/// Safely terminates an external process by PID (never DevHelper itself or PID 0/1).
pub fn terminate_external_pid(pid: u32) -> Result<(), String> {
    if pid <= 1 {
        return Err("Refusing to terminate system process".to_string());
    }
    if pid == std::process::id() {
        return Err("Refusing to terminate DevHelper itself".to_string());
    }

    #[cfg(unix)]
    {
        use std::thread;
        use std::time::Duration;

        let res = unsafe { libc::kill(pid as i32, libc::SIGTERM) };
        if res != 0 {
            let err = std::io::Error::last_os_error();
            return Err(format!("Failed to stop PID {pid}: {err}"));
        }

        // Wait up to 600ms for graceful shutdown
        for _ in 0..12 {
            thread::sleep(Duration::from_millis(50));
            let alive = unsafe { libc::kill(pid as i32, 0) } == 0;
            if !alive {
                return Ok(());
            }
        }

        // Force kill if still alive
        let _ = unsafe { libc::kill(pid as i32, libc::SIGKILL) };
        thread::sleep(Duration::from_millis(80));
        Ok(())
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let out = Command::new("taskkill")
            .args(["/T", "/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Failed to invoke taskkill: {e}"))?;

        if !out.status.success() {
            let force = Command::new("taskkill")
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Failed to force stop PID {pid}: {e}"))?;
            if !force.status.success() {
                let stderr = String::from_utf8_lossy(&force.stderr);
                return Err(format!("Failed to stop PID {pid}: {}", stderr.trim()));
            }
        }
        Ok(())
    }
}

// ---------- Platform-specific OS listener inspection ----------

#[cfg(unix)]
fn collect_os_listeners() -> Vec<RawListener> {
    // Try lsof first (standard on macOS and common on Linux)
    if let Ok(output) = Command::new("lsof")
        .args(["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"])
        .output()
    {
        if output.status.success() || !output.stdout.is_empty() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let mut listeners = parse_lsof_output(&stdout);
            enrich_unix_command_lines(&mut listeners);
            return listeners;
        }
    }

    // Linux fallback: `ss -tlnpH`
    #[cfg(not(target_os = "macos"))]
    {
        if let Ok(output) = Command::new("ss").args(["-tlnpH"]).output() {
            if output.status.success() {
                let stdout = String::from_utf8_lossy(&output.stdout);
                let mut listeners = parse_ss_output(&stdout);
                enrich_unix_command_lines(&mut listeners);
                return listeners;
            }
        }
    }

    Vec::new()
}

#[cfg(unix)]
fn enrich_unix_command_lines(listeners: &mut [RawListener]) {
    let pids: Vec<String> = {
        let mut set = BTreeSet::new();
        for l in listeners.iter() {
            set.insert(l.pid);
        }
        set.into_iter().map(|p| p.to_string()).collect()
    };

    if pids.is_empty() {
        return;
    }

    let pid_arg = pids.join(",");
    let Ok(output) = Command::new("ps")
        .args(["-p", &pid_arg, "-o", "pid=,args="])
        .output()
    else {
        return;
    };

    if !output.status.success() {
        return;
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut cmd_map: HashMap<u32, String> = HashMap::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        if let (Some(pid_str), Some(args)) = (parts.next(), parts.next()) {
            if let Ok(pid) = pid_str.parse::<u32>() {
                let cmd = args.trim();
                if !cmd.is_empty() {
                    let short = if cmd.len() > 260 {
                        format!("{}…", &cmd[..260])
                    } else {
                        cmd.to_string()
                    };
                    cmd_map.insert(pid, short);
                }
            }
        }
    }

    for l in listeners.iter_mut() {
        if let Some(cmd) = cmd_map.get(&l.pid) {
            l.command_line = Some(cmd.clone());
        }
    }
}

#[cfg(unix)]
fn collect_proc_tree() -> HashMap<u32, ProcTreeEntry> {
    let Ok(output) = Command::new("ps")
        .args(["-axo", "pid=,ppid=,pgid="])
        .output()
    else {
        return HashMap::new();
    };
    if !output.status.success() {
        return HashMap::new();
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_ps_tree(&stdout)
}

#[cfg(windows)]
fn collect_os_listeners() -> Vec<RawListener> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let Ok(output) = Command::new("netstat")
        .args(["-ano", "-p", "TCP"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    else {
        return Vec::new();
    };

    if !output.status.success() {
        return Vec::new();
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut listeners = parse_windows_netstat(&stdout);

    // Enrich process names via `tasklist /FO CSV /NH`
    if !listeners.is_empty() {
        if let Ok(tl) = Command::new("tasklist")
            .args(["/FO", "CSV", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if tl.status.success() {
                let tl_out = String::from_utf8_lossy(&tl.stdout);
                let names = parse_windows_tasklist(&tl_out);
                for l in &mut listeners {
                    if let Some(name) = names.get(&l.pid) {
                        l.process_name = name.clone();
                    }
                }
            }
        }
    }

    listeners
}

#[cfg(windows)]
fn collect_proc_tree() -> HashMap<u32, ProcTreeEntry> {
    // On Windows, `find_managed_owner` also matches via direct PID and detected URLs.
    HashMap::new()
}

fn parse_host_and_port(endpoint: &str) -> Option<(String, u16)> {
    let trimmed = endpoint.trim();
    // Strip trailing "(LISTEN)" or similar if ever present
    let clean = trimmed.split_whitespace().next()?;
    let (host, port_str) = clean.rsplit_once(':')?;
    let port = port_str.parse::<u32>().ok().and_then(is_valid_local_port)?;
    let normalized_host = match host {
        "" | "*" | "0.0.0.0" | "[::]" | "::" => "*".to_string(),
        other => other.to_string(),
    };
    Some((normalized_host, port))
}

#[allow(dead_code)]
fn parse_lsof_output(output: &str) -> Vec<RawListener> {
    let mut listeners = Vec::new();
    let mut cur_pid: Option<u32> = None;
    let mut cur_cmd = String::new();

    for line in output.lines() {
        let Some(prefix) = line.chars().next() else {
            continue;
        };
        let rest = &line[prefix.len_utf8()..];
        match prefix {
            'p' => {
                cur_pid = rest.trim().parse::<u32>().ok();
                cur_cmd.clear();
            }
            'c' => {
                cur_cmd = rest.trim().to_string();
            }
            'n' => {
                if let Some(pid) = cur_pid {
                    if let Some((address, port)) = parse_host_and_port(rest) {
                        listeners.push(RawListener {
                            port,
                            address,
                            pid,
                            process_name: if cur_cmd.is_empty() {
                                format!("PID {pid}")
                            } else {
                                cur_cmd.clone()
                            },
                            command_line: None,
                        });
                    }
                }
            }
            _ => {}
        }
    }

    listeners
}

#[allow(dead_code)]
fn parse_ss_output(output: &str) -> Vec<RawListener> {
    static PID_RE: OnceLock<Regex> = OnceLock::new();
    let pid_re = PID_RE.get_or_init(|| {
        Regex::new(r#"\("([^"]+)",pid=(\d+)"#).expect("valid ss pid regex")
    });

    let mut listeners = Vec::new();
    for line in output.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 4 {
            continue;
        }
        let Some((address, port)) = parse_host_and_port(cols[3]) else {
            continue;
        };
        if let Some(caps) = pid_re.captures(line) {
            let name = caps.get(1).map(|m| m.as_str()).unwrap_or("unknown");
            if let Some(pid) = caps.get(2).and_then(|m| m.as_str().parse::<u32>().ok()) {
                listeners.push(RawListener {
                    port,
                    address,
                    pid,
                    process_name: name.to_string(),
                    command_line: None,
                });
            }
        }
    }
    listeners
}

#[allow(dead_code)]
fn parse_windows_netstat(output: &str) -> Vec<RawListener> {
    let mut listeners = Vec::new();
    for line in output.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        // Format: TCP  127.0.0.1:5173  0.0.0.0:0  LISTENING  12345
        if cols.len() < 5 {
            continue;
        }
        if !cols[0].eq_ignore_ascii_case("TCP") || !cols[3].eq_ignore_ascii_case("LISTENING") {
            continue;
        }
        let Some((address, port)) = parse_host_and_port(cols[1]) else {
            continue;
        };
        let Ok(pid) = cols[4].parse::<u32>() else {
            continue;
        };
        if pid == 0 {
            continue;
        }
        listeners.push(RawListener {
            port,
            address,
            pid,
            process_name: format!("PID {pid}"),
            command_line: None,
        });
    }
    listeners
}

#[allow(dead_code)]
fn parse_windows_tasklist(output: &str) -> HashMap<u32, String> {
    let mut map = HashMap::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('"') {
            continue;
        }
        // CSV fields: "node.exe","12345","Console","1","50,000 K"
        let parts: Vec<&str> = trimmed.split("\",\"").collect();
        if parts.len() >= 2 {
            let name = parts[0].trim_start_matches('"').to_string();
            if let Ok(pid) = parts[1].trim_matches('"').parse::<u32>() {
                map.insert(pid, name);
            }
        }
    }
    map
}

#[allow(dead_code)]
fn parse_ps_tree(output: &str) -> HashMap<u32, ProcTreeEntry> {
    let mut map = HashMap::new();
    for line in output.lines() {
        let mut iter = line.split_whitespace();
        let (Some(pid_s), Some(ppid_s), Some(pgid_s)) = (iter.next(), iter.next(), iter.next())
        else {
            continue;
        };
        if let (Ok(pid), Ok(ppid), Ok(pgid)) = (
            pid_s.parse::<u32>(),
            ppid_s.parse::<u32>(),
            pgid_s.parse::<u32>(),
        ) {
            map.insert(pid, ProcTreeEntry { ppid, pgid });
        }
    }
    map
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ActionSource, ProjectAction};

    #[test]
    fn extracts_ports_from_urls_env_and_commands() {
        assert_eq!(extract_port_from_url("http://localhost:5173"), Some(5173));
        assert_eq!(
            extract_port_from_url("http://127.0.0.1:8000/docs"),
            Some(8000)
        );
        assert_eq!(extract_port_from_url("https://[::1]:3000/"), Some(3000));
        assert_eq!(extract_port_from_url("https://example.com:8080"), None);

        assert_eq!(extract_ports_from_command("vite --port 4173"), vec![4173]);
        assert_eq!(extract_ports_from_command("next dev -p 3001"), vec![3001]);
        assert_eq!(
            extract_ports_from_command("PORT=8080 npm run dev"),
            vec![8080]
        );
        assert_eq!(
            extract_ports_from_command("python manage.py runserver 0.0.0.0:8001"),
            vec![8001]
        );
        // Should NOT falsely capture crate name from `cargo run -p my-crate`
        assert!(extract_ports_from_command("cargo run -p my-crate").is_empty());

        let mut env = HashMap::new();
        env.insert("PORT".to_string(), "9090".to_string());
        let combined = extract_ports_from_action(
            Some("http://localhost:5173"),
            &env,
            "vite --port 5173",
            None,
            &ActionKind::Dev,
            &[5174],
        );
        assert_eq!(combined, vec![5173, 5174, 9090]);
    }

    #[test]
    fn detects_runtime_port_conflict_log_lines() {
        let node_err =
            detect_port_conflict_in_log("Error: listen EADDRINUSE: address already in use :::3000")
                .expect("should detect node EADDRINUSE");
        assert_eq!(node_err.port, Some(3000));

        let vite_warn =
            detect_port_conflict_in_log("Port 5173 is in use, trying another one...")
                .expect("should detect vite warning");
        assert_eq!(vite_warn.port, Some(5173));

        let next_err = detect_port_conflict_in_log("⨯ Port 3000 is already in use.")
            .expect("should detect nextjs error");
        assert_eq!(next_err.port, Some(3000));

        let rust_err = detect_port_conflict_in_log(
            "Error: Address already in use (os error 48) binding 127.0.0.1:8080",
        )
        .expect("should detect rust error");
        assert_eq!(rust_err.port, Some(8080));

        let go_err = detect_port_conflict_in_log(
            "listen tcp :8081: bind: address already in use",
        )
        .expect("should detect go error");
        assert_eq!(go_err.port, Some(8081));

        assert!(detect_port_conflict_in_log("Server listening on http://localhost:3000").is_none());
    }

    #[test]
    fn parses_lsof_and_windows_netstat_outputs() {
        let lsof_sample = "\
p749
cControlCenter
f9
n*:7000
f10
n*:5000
p81837
cnode
f16
n127.0.0.1:5173
f17
n[::1]:3000
";
        let parsed = parse_lsof_output(lsof_sample);
        assert_eq!(parsed.len(), 4);
        assert_eq!(parsed[0].pid, 749);
        assert_eq!(parsed[0].port, 7000);
        assert_eq!(parsed[2].process_name, "node");
        assert_eq!(parsed[2].port, 5173);
        assert_eq!(parsed[3].port, 3000);

        let netstat_sample = "\
  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       4420
  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       9912
  TCP    127.0.0.1:5173         127.0.0.1:50122        ESTABLISHED     9912
";
        let win_parsed = parse_windows_netstat(netstat_sample);
        assert_eq!(win_parsed.len(), 2);
        assert_eq!(win_parsed[0].port, 3000);
        assert_eq!(win_parsed[0].pid, 4420);
        assert_eq!(win_parsed[1].port, 5173);
        assert_eq!(win_parsed[1].pid, 9912);
    }

    #[test]
    fn maps_descendant_pid_to_managed_process_and_detects_conflicts() {
        let make_project = |name: &str, path: &str, port: u16| ProjectInfo {
            id: path.to_string(),
            name: name.to_string(),
            path: path.to_string(),
            workspace_dir: "/ws".to_string(),
            description: None,
            stacks: vec!["vite".to_string()],
            tags: vec![],
            git_branch: None,
            has_config: false,
            config_path: None,
            config_error: None,
            actions: vec![ProjectAction {
                id: "dev".to_string(),
                name: "Start Dev".to_string(),
                description: None,
                command: Some("npm run dev".to_string()),
                macos: None,
                windows: None,
                resolved_command: "npm run dev".to_string(),
                cwd: None,
                env: HashMap::new(),
                url: Some(format!("http://localhost:{port}")),
                ports: vec![port],
                kind: ActionKind::Dev,
                primary: true,
                source: ActionSource::Detected,
            }],
        };

        let proj_a = make_project("App A", "/ws/app-a", 5173);
        let proj_b = make_project("App B", "/ws/app-b", 5173);
        let proj_c = make_project("App C", "/ws/app-c", 3000);

        let snap_a = ProcessStateSnapshot {
            key: process_key("/ws/app-a", "dev"),
            project_path: "/ws/app-a".to_string(),
            project_name: "App A".to_string(),
            action_id: "dev".to_string(),
            action_name: "Start Dev".to_string(),
            command: "npm run dev".to_string(),
            status: ProcessStatus::Running,
            pid: Some(1000), // shell pid
            exit_code: None,
            started_at: 1,
            ended_at: None,
            detected_urls: vec!["http://localhost:5173".to_string()],
            port_conflict: None,
        };

        // Child process 1002 (node) spawned by 1001 (npm) spawned by 1000 (zsh)
        let proc_tree = parse_ps_tree("1000 1 1000\n1001 1000 1000\n1002 1001 1000\n9999 1 9999\n");
        let raw = vec![
            RawListener {
                port: 5173,
                address: "127.0.0.1".to_string(),
                pid: 1002,
                process_name: "node".to_string(),
                command_line: Some("node vite".to_string()),
            },
            RawListener {
                port: 3000,
                address: "*".to_string(),
                pid: 9999,
                process_name: "python3".to_string(),
                command_line: Some("python3 -m http.server 3000".to_string()),
            },
        ];

        let mapped = map_listeners_to_managed(raw, &proc_tree, std::slice::from_ref(&snap_a));
        let lp_5173 = mapped.iter().find(|l| l.port == 5173).unwrap();
        assert_eq!(
            lp_5173.managed_process_key.as_deref(),
            Some("/ws/app-a::dev")
        );
        let lp_3000 = mapped.iter().find(|l| l.port == 3000).unwrap();
        assert!(lp_3000.managed_process_key.is_none());

        let report = analyze_port_status_with_listeners(
            &[proj_a, proj_b, proj_c],
            &[snap_a],
            mapped,
        );

        // App A should NOT have an Occupied conflict with itself
        assert!(!report.conflicts.iter().any(|c| {
            c.project_name == "App A"
                && matches!(
                    c.kind,
                    PortConflictKind::OccupiedByApp | PortConflictKind::OccupiedByExternal
                )
        }));

        // App B SHOULD have an OccupiedByApp conflict pointing to App A
        let b_conflict = report
            .conflicts
            .iter()
            .find(|c| c.project_name == "App B" && c.kind == PortConflictKind::OccupiedByApp)
            .expect("App B should see App A holding 5173");
        assert_eq!(b_conflict.port, Some(5173));
        assert_eq!(b_conflict.blocker_project_name.as_deref(), Some("App A"));

        // App C SHOULD have an OccupiedByExternal conflict pointing to python3 (PID 9999)
        let c_conflict = report
            .conflicts
            .iter()
            .find(|c| c.project_name == "App C" && c.kind == PortConflictKind::OccupiedByExternal)
            .expect("App C should see external python3 holding 3000");
        assert_eq!(c_conflict.blocker_pid, Some(9999));
        assert_eq!(c_conflict.blocker_name.as_deref(), Some("python3"));

        // App A & App B should both have SharedConfig informational entries for port 5173
        assert!(report
            .conflicts
            .iter()
            .any(|c| c.project_name == "App A" && c.kind == PortConflictKind::SharedConfig));
    }

    #[test]
    fn enriches_runtime_bind_error_with_live_blocker() {
        let proj = ProjectInfo {
            id: "/ws/api".to_string(),
            name: "API Server".to_string(),
            path: "/ws/api".to_string(),
            workspace_dir: "/ws".to_string(),
            description: None,
            stacks: vec!["node".to_string()],
            tags: vec![],
            git_branch: None,
            has_config: false,
            config_path: None,
            config_error: None,
            actions: vec![ProjectAction {
                id: "dev".to_string(),
                name: "Start API".to_string(),
                description: None,
                command: Some("node server.js".to_string()),
                macos: None,
                windows: None,
                resolved_command: "node server.js".to_string(),
                cwd: None,
                env: HashMap::new(),
                url: None,
                ports: vec![],
                kind: ActionKind::Dev,
                primary: true,
                source: ActionSource::Detected,
            }],
        };

        let failed_snap = ProcessStateSnapshot {
            key: process_key("/ws/api", "dev"),
            project_path: "/ws/api".to_string(),
            project_name: "API Server".to_string(),
            action_id: "dev".to_string(),
            action_name: "Start API".to_string(),
            command: "node server.js".to_string(),
            status: ProcessStatus::Failed,
            pid: Some(2222),
            exit_code: Some(1),
            started_at: 10,
            ended_at: Some(20),
            detected_urls: vec![],
            port_conflict: Some(DetectedPortConflict {
                port: Some(8080),
                message: "Error: listen EADDRINUSE: address already in use :::8080".to_string(),
                detected_at: 15,
            }),
        };

        let listeners = vec![ListeningPort {
            port: 8080,
            address: "127.0.0.1".to_string(),
            pid: 5555,
            process_name: "docker-proxy".to_string(),
            command_line: Some("docker-proxy -host-port 8080".to_string()),
            managed_process_key: None,
            managed_project_path: None,
            managed_project_name: None,
            managed_action_name: None,
        }];

        let report = analyze_port_status_with_listeners(&[proj], &[failed_snap], listeners);
        assert_eq!(report.conflicts.len(), 1);
        let c = &report.conflicts[0];
        assert_eq!(c.kind, PortConflictKind::RuntimeBindError);
        assert_eq!(c.severity, ConflictSeverity::Error);
        assert_eq!(c.port, Some(8080));
        assert_eq!(c.blocker_pid, Some(5555));
        assert_eq!(c.blocker_name.as_deref(), Some("docker-proxy"));
        assert!(c.summary.contains("docker-proxy"));
    }

    #[test]
    fn detects_ports_from_vite_tauri_and_compose_files() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("devhelper_port_files_{nanos}"));
        fs::create_dir_all(dir.join("src-tauri")).unwrap();

        fs::write(
            dir.join("vite.config.ts"),
            "export default { server: { port: 1420, strictPort: true } };",
        )
        .unwrap();
        fs::write(
            dir.join("src-tauri").join("tauri.conf.json"),
            r#"{"build":{"devUrl":"http://localhost:1420"}}"#,
        )
        .unwrap();
        fs::write(
            dir.join("docker-compose.yml"),
            "services:\n  db:\n    image: postgres\n    ports:\n      - \"5432:5432\"\n      - '127.0.0.1:6379:6379'\n",
        )
        .unwrap();

        assert_eq!(detect_vite_config_port(&dir), Some(1420));
        assert_eq!(
            detect_tauri_dev_url(&dir).as_deref(),
            Some("http://localhost:1420")
        );
        assert_eq!(detect_docker_compose_ports(&dir), vec![5432, 6379]);

        let _ = fs::remove_dir_all(&dir);
    }
}
