mod config;
mod discovery;
mod models;
mod ports;
mod runner;
mod settings;
mod skill;
mod tray;

use crate::config::generate_starter_toml;
use crate::discovery::{inspect_project, scan_workspaces};
use crate::models::{
    AppSettings, LogLine, PortStatusReport, ProcessStateSnapshot, ProjectInfo, SkillInstallResult,
    SuggestedWorkspace,
};
use crate::ports::{analyze_port_status, terminate_external_pid};
use crate::runner::ProcessManager;
use crate::settings::{detect_suggested_workspaces, load_settings, save_settings};
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State, WindowEvent};

pub struct AppState {
    pub settings: Mutex<AppSettings>,
    pub projects: Mutex<Vec<ProjectInfo>>,
    pub processes: ProcessManager,
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[tauri::command]
fn get_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> AppSettings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn get_suggested_workspaces() -> Vec<SuggestedWorkspace> {
    detect_suggested_workspaces()
}

#[tauri::command]
fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    new_settings: AppSettings,
) -> Result<AppSettings, String> {
    save_settings(&app, &new_settings)?;
    tray::set_tray_visible(&app, new_settings.tray_enabled);
    *state.settings.lock().unwrap() = new_settings.clone();
    tray::refresh_tray_menu(&app);
    Ok(new_settings)
}

#[tauri::command]
fn add_workspace_dir(
    app: AppHandle,
    state: State<'_, AppState>,
    dir: String,
) -> Result<Vec<ProjectInfo>, String> {
    let path = PathBuf::from(&dir);
    if !path.is_dir() {
        return Err(format!("Directory does not exist: {dir}"));
    }
    let canonical = fs::canonicalize(&path)
        .unwrap_or(path)
        .to_string_lossy()
        .to_string();

    let (dirs, depth) = {
        let mut settings = state.settings.lock().unwrap();
        if !settings.workspace_dirs.contains(&canonical) {
            settings.workspace_dirs.push(canonical);
            save_settings(&app, &settings)?;
        }
        (settings.workspace_dirs.clone(), settings.scan_depth)
    };

    let scanned = scan_workspaces(&dirs, depth);
    *state.projects.lock().unwrap() = scanned.clone();
    tray::refresh_tray_menu(&app);
    Ok(scanned)
}

#[tauri::command]
fn remove_workspace_dir(
    app: AppHandle,
    state: State<'_, AppState>,
    dir: String,
) -> Result<Vec<ProjectInfo>, String> {
    let (dirs, depth) = {
        let mut settings = state.settings.lock().unwrap();
        settings.workspace_dirs.retain(|d| d != &dir);
        save_settings(&app, &settings)?;
        (settings.workspace_dirs.clone(), settings.scan_depth)
    };

    let scanned = scan_workspaces(&dirs, depth);
    *state.projects.lock().unwrap() = scanned.clone();
    tray::refresh_tray_menu(&app);
    Ok(scanned)
}

#[tauri::command]
fn scan_projects(app: AppHandle, state: State<'_, AppState>) -> Vec<ProjectInfo> {
    let (dirs, depth) = {
        let settings = state.settings.lock().unwrap();
        (settings.workspace_dirs.clone(), settings.scan_depth)
    };
    let scanned = scan_workspaces(&dirs, depth);
    *state.projects.lock().unwrap() = scanned.clone();
    tray::refresh_tray_menu(&app);
    scanned
}

#[tauri::command]
fn toggle_favorite(
    app: AppHandle,
    state: State<'_, AppState>,
    project_path: String,
) -> Result<AppSettings, String> {
    let updated = {
        let mut settings = state.settings.lock().unwrap();
        if let Some(pos) = settings.favorites.iter().position(|p| p == &project_path) {
            settings.favorites.remove(pos);
        } else {
            settings.favorites.push(project_path);
        }
        save_settings(&app, &settings)?;
        settings.clone()
    };
    tray::refresh_tray_menu(&app);
    Ok(updated)
}

#[tauri::command]
fn start_project_action(
    app: AppHandle,
    state: State<'_, AppState>,
    project_path: String,
    action_id: String,
) -> Result<ProcessStateSnapshot, String> {
    let (project_name, action) = {
        let projects = state.projects.lock().unwrap();
        let proj = projects
            .iter()
            .find(|p| p.path == project_path)
            .ok_or_else(|| format!("Project not found: {project_path}"))?;
        let action = proj
            .actions
            .iter()
            .find(|a| a.id == action_id)
            .cloned()
            .ok_or_else(|| format!("Action '{action_id}' not found in {}", proj.name))?;
        (proj.name.clone(), action)
    };

    // Track recent run timestamp
    {
        let mut settings = state.settings.lock().unwrap();
        settings.recent_runs.insert(project_path.clone(), now_millis());
        let _ = save_settings(&app, &settings);
    }

    state
        .processes
        .start_action(&app, &project_path, &project_name, &action)
}

#[tauri::command]
fn stop_project_action(
    app: AppHandle,
    state: State<'_, AppState>,
    process_key: String,
) -> Result<(), String> {
    state.processes.stop_process(&app, &process_key)
}

#[tauri::command]
fn stop_all_processes(app: AppHandle, state: State<'_, AppState>) {
    state.processes.stop_all(&app);
}

#[tauri::command]
fn list_processes(state: State<'_, AppState>) -> Vec<ProcessStateSnapshot> {
    state.processes.list_snapshots()
}

#[tauri::command]
fn get_process_logs(state: State<'_, AppState>, process_key: String) -> Vec<LogLine> {
    state.processes.get_logs(&process_key)
}

#[tauri::command]
fn clear_process_logs(state: State<'_, AppState>, process_key: String) {
    state.processes.clear_logs(&process_key);
}

#[tauri::command]
async fn get_port_status(state: State<'_, AppState>) -> Result<PortStatusReport, String> {
    let projects = state.projects.lock().unwrap().clone();
    let snapshots = state.processes.list_snapshots();
    tauri::async_runtime::spawn_blocking(move || analyze_port_status(&projects, &snapshots))
        .await
        .map_err(|e| format!("Failed to scan localhost ports: {e}"))
}

#[tauri::command]
async fn kill_port_process(
    app: AppHandle,
    state: State<'_, AppState>,
    pid: u32,
) -> Result<PortStatusReport, String> {
    let projects = state.projects.lock().unwrap().clone();
    let snapshots = state.processes.list_snapshots();

    // If this PID belongs to a running DevHelper managed process, stop it cleanly via ProcessManager
    let managed_key = {
        let initial_snapshots = snapshots.clone();
        tauri::async_runtime::spawn_blocking(move || {
            crate::ports::scan_listening_ports(&initial_snapshots)
                .into_iter()
                .find(|lp| lp.pid == pid)
                .and_then(|lp| lp.managed_process_key)
        })
        .await
        .map_err(|e| format!("Failed to inspect PID {pid}: {e}"))?
    };

    if let Some(key) = managed_key {
        state.processes.stop_process(&app, &key)?;
    } else {
        tauri::async_runtime::spawn_blocking(move || terminate_external_pid(pid))
            .await
            .map_err(|e| format!("Failed to terminate PID {pid}: {e}"))??;
    }

    let updated_snapshots = state.processes.list_snapshots();
    tauri::async_runtime::spawn_blocking(move || analyze_port_status(&projects, &updated_snapshots))
        .await
        .map_err(|e| format!("Failed to refresh localhost ports: {e}"))
}

#[tauri::command]
fn create_project_config(
    app: AppHandle,
    state: State<'_, AppState>,
    project_path: String,
) -> Result<ProjectInfo, String> {
    let project = {
        let projects = state.projects.lock().unwrap();
        projects
            .iter()
            .find(|p| p.path == project_path)
            .cloned()
            .ok_or_else(|| format!("Project not found: {project_path}"))?
    };

    let config_file = PathBuf::from(&project.path).join("devhelper.toml");
    if !config_file.exists() {
        let content = generate_starter_toml(
            &project.name,
            project.description.as_deref(),
            &project.stacks,
            &project.actions,
        );
        fs::write(&config_file, content)
            .map_err(|e| format!("Failed to write devhelper.toml: {e}"))?;
    }

    let refreshed = inspect_project(&PathBuf::from(&project.path), &project.workspace_dir)
        .ok_or("Failed to re-inspect project after creating config")?;

    {
        let mut projects = state.projects.lock().unwrap();
        if let Some(existing) = projects.iter_mut().find(|p| p.path == project_path) {
            *existing = refreshed.clone();
        }
    }
    tray::refresh_tray_menu(&app);

    Ok(refreshed)
}

#[tauri::command]
fn read_project_config(project_path: String) -> Result<String, String> {
    let path = crate::config::find_config_path(&PathBuf::from(&project_path))
        .ok_or("No devhelper.toml found in this project")?;
    fs::read_to_string(&path).map_err(|e| format!("Failed to read config: {e}"))
}

#[tauri::command]
fn save_project_config(
    app: AppHandle,
    state: State<'_, AppState>,
    project_path: String,
    content: String,
) -> Result<ProjectInfo, String> {
    // Validate TOML syntax before saving
    toml::from_str::<crate::config::DevHelperConfig>(&content)
        .map_err(|e| format!("Invalid devhelper.toml syntax: {e}"))?;

    let path = crate::config::find_config_path(&PathBuf::from(&project_path))
        .unwrap_or_else(|| PathBuf::from(&project_path).join("devhelper.toml"));
    fs::write(&path, content).map_err(|e| format!("Failed to save devhelper.toml: {e}"))?;

    let workspace_dir = {
        let projects = state.projects.lock().unwrap();
        projects
            .iter()
            .find(|p| p.path == project_path)
            .map(|p| p.workspace_dir.clone())
            .unwrap_or_default()
    };

    let refreshed = inspect_project(&PathBuf::from(&project_path), &workspace_dir)
        .ok_or("Failed to re-inspect project")?;

    {
        let mut projects = state.projects.lock().unwrap();
        if let Some(existing) = projects.iter_mut().find(|p| p.path == project_path) {
            *existing = refreshed.clone();
        }
    }
    tray::refresh_tray_menu(&app);

    Ok(refreshed)
}

#[tauri::command]
fn open_in_terminal(path: String) -> Result<(), String> {
    let dir = PathBuf::from(&path);
    if !dir.exists() {
        return Err(format!("Path does not exist: {path}"));
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-a", "Terminal", &path])
            .spawn()
            .map_err(|e| format!("Failed to open Terminal: {e}"))?;
    }

    #[cfg(target_os = "windows")]
    {
        // Try Windows Terminal (`wt`) first, fall back to cmd.exe
        let wt_res = Command::new("wt").args(["-d", &path]).spawn();
        if wt_res.is_err() {
            Command::new("cmd")
                .args(["/C", "start", "cmd", "/K", &format!("cd /d \"{}\"", path)])
                .spawn()
                .map_err(|e| format!("Failed to open Command Prompt: {e}"))?;
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("x-terminal-emulator")
            .current_dir(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open terminal: {e}"))?;
    }

    Ok(())
}

#[tauri::command]
fn get_skill_content() -> String {
    skill::get_skill_content()
}

#[tauri::command]
fn install_skill(
    target: String,
    project_path: Option<String>,
) -> Result<SkillInstallResult, String> {
    skill::install_skill(&target, project_path.as_deref())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let loaded_settings = load_settings(app.handle());
            let initial_projects =
                scan_workspaces(&loaded_settings.workspace_dirs, loaded_settings.scan_depth);

            app.manage(AppState {
                settings: Mutex::new(loaded_settings),
                projects: Mutex::new(initial_projects),
                processes: ProcessManager::new(),
            });

            if let Err(err) = tray::setup_tray(app.handle()) {
                eprintln!("Tray setup warning: {err}");
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let state = app.state::<AppState>();
                let close_to_tray = {
                    let s = state.settings.lock().unwrap();
                    s.tray_enabled && s.close_to_tray
                };
                if close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    state.processes.stop_all(app);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_platform,
            get_settings,
            get_suggested_workspaces,
            update_settings,
            add_workspace_dir,
            remove_workspace_dir,
            scan_projects,
            toggle_favorite,
            start_project_action,
            stop_project_action,
            stop_all_processes,
            list_processes,
            get_process_logs,
            clear_process_logs,
            get_port_status,
            kill_port_process,
            create_project_config,
            read_project_config,
            save_project_config,
            open_in_terminal,
            get_skill_content,
            install_skill,
        ])
        .run(tauri::generate_context!())
        .expect("error while running DevHelper");
}
