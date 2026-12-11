use crate::models::{ProcessStatus, ProjectInfo};
use crate::AppState;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub const TRAY_ID: &str = "devhelper-tray";

pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let menu = build_tray_menu(app)?;
    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or("Missing default window icon")?;

    let tray = TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("DevHelper — Local App Launcher")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| {
            handle_tray_menu_event(app, event.id().as_ref());
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let _ = tray;
            }
        })
        .build(app)
        .map_err(|e| format!("Failed to build tray icon: {e}"))?;

    let state = app.state::<AppState>();
    let enabled = state.settings.lock().unwrap().tray_enabled;
    let _ = tray.set_visible(enabled);

    Ok(())
}

pub fn set_tray_visible(app: &AppHandle, visible: bool) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_visible(visible);
    }
}

pub fn refresh_tray_menu(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    if let Ok(menu) = build_tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }

    let state = app.state::<AppState>();
    let running = state.processes.running_count();
    let tooltip = if running > 0 {
        format!("DevHelper — {running} app(s) running")
    } else {
        "DevHelper — Local App Launcher".to_string()
    };
    let _ = tray.set_tooltip(Some(tooltip));
}

fn build_tray_menu(app: &AppHandle) -> Result<Menu<tauri::Wry>, String> {
    let state = app.state::<AppState>();
    let snapshots = state.processes.list_snapshots();
    let projects: Vec<ProjectInfo> = state.projects.lock().unwrap().clone();
    let settings = state.settings.lock().unwrap().clone();

    let running: Vec<_> = snapshots
        .into_iter()
        .filter(|s| s.status == ProcessStatus::Running)
        .collect();

    let menu = Menu::new(app).map_err(|e| e.to_string())?;

    let open_item = MenuItem::with_id(app, "open", "Open DevHelper", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    menu.append(&open_item).map_err(|e| e.to_string())?;

    if !running.is_empty() {
        menu.append(&PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;

        let header = MenuItem::with_id(
            app,
            "hdr_running",
            format!("Running ({})", running.len()),
            false,
            None::<&str>,
        )
        .map_err(|e| e.to_string())?;
        menu.append(&header).map_err(|e| e.to_string())?;

        for proc in &running {
            let label = format!("● {} — {} (Stop)", proc.project_name, proc.action_name);
            let id = format!("stop::{}", proc.key);
            let item = MenuItem::with_id(app, id, label, true, None::<&str>)
                .map_err(|e| e.to_string())?;
            menu.append(&item).map_err(|e| e.to_string())?;
        }

        let stop_all = MenuItem::with_id(app, "stop_all", "Stop All Running", true, None::<&str>)
            .map_err(|e| e.to_string())?;
        menu.append(&stop_all).map_err(|e| e.to_string())?;
    }

    // Quick launch list: favorites first, then recently run, up to 10 items
    let mut launchable: Vec<&ProjectInfo> = projects
        .iter()
        .filter(|p| !p.actions.is_empty())
        .collect();

    launchable.sort_by(|a, b| {
        let a_fav = settings.favorites.contains(&a.path);
        let b_fav = settings.favorites.contains(&b.path);
        let a_rec = settings.recent_runs.get(&a.path).copied().unwrap_or(0);
        let b_rec = settings.recent_runs.get(&b.path).copied().unwrap_or(0);
        b_fav
            .cmp(&a_fav)
            .then_with(|| b_rec.cmp(&a_rec))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    if !launchable.is_empty() {
        menu.append(&PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;

        let header = MenuItem::with_id(app, "hdr_quick", "Quick Launch", false, None::<&str>)
            .map_err(|e| e.to_string())?;
        menu.append(&header).map_err(|e| e.to_string())?;

        for proj in launchable.into_iter().take(10) {
            let Some(action) = proj.actions.iter().find(|a| a.primary).or(proj.actions.first())
            else {
                continue;
            };
            let is_running = running
                .iter()
                .any(|r| r.project_path == proj.path && r.action_id == action.id);
            if is_running {
                continue;
            }
            let prefix = if settings.favorites.contains(&proj.path) {
                "★ "
            } else {
                "▶ "
            };
            let label = format!("{}{} ({})", prefix, proj.name, action.name);
            let id = format!("start::{}::{}", proj.path, action.id);
            let item = MenuItem::with_id(app, id, label, true, None::<&str>)
                .map_err(|e| e.to_string())?;
            menu.append(&item).map_err(|e| e.to_string())?;
        }
    }

    menu.append(&PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;

    let quit_item = MenuItem::with_id(app, "quit", "Quit DevHelper", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    menu.append(&quit_item).map_err(|e| e.to_string())?;

    Ok(menu)
}

fn handle_tray_menu_event(app: &AppHandle, id: &str) {
    match id {
        "open" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }
        "stop_all" => {
            let state = app.state::<AppState>();
            state.processes.stop_all(app);
        }
        "quit" => {
            let state = app.state::<AppState>();
            state.processes.stop_all(app);
            app.exit(0);
        }
        other => {
            if let Some(key) = other.strip_prefix("stop::") {
                let state = app.state::<AppState>();
                let _ = state.processes.stop_process(app, key);
            } else if let Some(rest) = other.strip_prefix("start::") {
                if let Some((project_path, action_id)) = rest.rsplit_once("::") {
                    let state = app.state::<AppState>();
                    let target = {
                        let projects = state.projects.lock().unwrap();
                        projects.iter().find(|p| p.path == project_path).and_then(|p| {
                            p.actions
                                .iter()
                                .find(|a| a.id == action_id)
                                .cloned()
                                .map(|a| (p.name.clone(), a))
                        })
                    };
                    if let Some((project_name, action)) = target {
                        let _ = state
                            .processes
                            .start_action(app, project_path, &project_name, &action);
                        let _ = app.emit("tray-launched", project_path);
                    }
                }
            }
        }
    }
}
