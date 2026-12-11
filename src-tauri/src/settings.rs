use crate::models::{AppSettings, SuggestedWorkspace};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn settings_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    fs::create_dir_all(&config_dir)
        .map_err(|e| format!("Failed to create app config directory: {e}"))?;
    Ok(config_dir.join("settings.json"))
}

pub fn load_settings(app: &AppHandle) -> AppSettings {
    let path = match settings_file_path(app) {
        Ok(p) => p,
        Err(_) => return AppSettings::default(),
    };

    if !path.exists() {
        return AppSettings::default();
    }

    match fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => AppSettings::default(),
    }
}

pub fn save_settings(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let path = settings_file_path(app)?;
    let content = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    fs::write(&path, content).map_err(|e| format!("Failed to write settings: {e}"))
}

pub fn detect_suggested_workspaces() -> Vec<SuggestedWorkspace> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };

    let candidates = [
        ("projects", "~/projects"),
        ("Projects", "~/Projects"),
        ("code", "~/code"),
        ("Code", "~/Code"),
        ("dev", "~/dev"),
        ("Dev", "~/Dev"),
        ("Developer", "~/Developer"),
        ("workspace", "~/workspace"),
        ("repos", "~/repos"),
        ("src", "~/src"),
    ];

    let mut seen = std::collections::HashSet::new();
    let mut results = Vec::new();

    for (folder, label) in candidates {
        let candidate = home.join(folder);
        if candidate.is_dir() {
            // Canonicalize to avoid duplicates on case-insensitive macOS/Windows filesystems
            let canonical = fs::canonicalize(&candidate).unwrap_or(candidate.clone());
            let key = canonical.to_string_lossy().to_string();
            if seen.insert(key.clone()) {
                let count = fs::read_dir(&canonical)
                    .map(|entries| {
                        entries
                            .flatten()
                            .filter(|e| {
                                e.path().is_dir()
                                    && !e
                                        .file_name()
                                        .to_string_lossy()
                                        .starts_with('.')
                            })
                            .count()
                    })
                    .unwrap_or(0);

                results.push(SuggestedWorkspace {
                    path: key,
                    label: label.to_string(),
                    project_count_hint: count,
                });
            }
        }
    }

    results
}
