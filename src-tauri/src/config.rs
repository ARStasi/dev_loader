use crate::models::{ActionKind, ActionSource, ProjectAction};
use crate::ports::extract_ports_from_action;
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Deserialize)]
pub struct DevHelperConfig {
    pub name: Option<String>,
    pub description: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub include_detected: bool,
    #[serde(default)]
    pub actions: Vec<ConfigAction>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ConfigAction {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub command: Option<String>,
    pub macos: Option<String>,
    pub windows: Option<String>,
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub url: Option<String>,
    pub port: Option<u16>,
    #[serde(default)]
    pub ports: Vec<u16>,
    #[serde(default)]
    pub kind: ActionKind,
    #[serde(default)]
    pub primary: bool,
}

pub fn find_config_path(project_dir: &Path) -> Option<PathBuf> {
    let candidates = ["devhelper.toml", ".devhelper.toml"];
    for name in candidates {
        let candidate = project_dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

pub fn load_project_config(project_dir: &Path) -> Option<(PathBuf, Result<DevHelperConfig, String>)> {
    let path = find_config_path(project_dir)?;
    let content = match fs::read_to_string(&path) {
        Ok(c) => c,
        Err(e) => return Some((path, Err(format!("Failed to read config: {e}")))),
    };

    match toml::from_str::<DevHelperConfig>(&content) {
        Ok(cfg) => Some((path, Ok(cfg))),
        Err(e) => Some((path, Err(format!("TOML syntax error: {e}")))),
    }
}

pub fn resolve_command_for_os(
    command: Option<&str>,
    macos: Option<&str>,
    windows: Option<&str>,
) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        if let Some(cmd) = macos.filter(|s| !s.trim().is_empty()) {
            return Some(cmd.to_string());
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(cmd) = windows.filter(|s| !s.trim().is_empty()) {
            return Some(cmd.to_string());
        }
    }

    if let Some(cmd) = command.filter(|s| !s.trim().is_empty()) {
        return Some(cmd.to_string());
    }

    // Fallback if only an OS-specific command exists
    macos
        .or(windows)
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string())
}

impl ConfigAction {
    pub fn into_project_action(self) -> Option<ProjectAction> {
        let resolved = resolve_command_for_os(
            self.command.as_deref(),
            self.macos.as_deref(),
            self.windows.as_deref(),
        )?;

        let mut explicit_ports = self.ports;
        if let Some(p) = self.port {
            explicit_ports.push(p);
        }

        let ports = extract_ports_from_action(
            self.url.as_deref(),
            &self.env,
            &resolved,
            self.description.as_deref(),
            &self.kind,
            &explicit_ports,
        );

        Some(ProjectAction {
            id: self.id,
            name: self.name,
            description: self.description,
            command: self.command,
            macos: self.macos,
            windows: self.windows,
            resolved_command: resolved,
            cwd: self.cwd,
            env: self.env,
            url: self.url,
            ports,
            kind: self.kind,
            primary: self.primary,
            source: ActionSource::Config,
        })
    }
}

pub fn generate_starter_toml(
    project_name: &str,
    description: Option<&str>,
    stacks: &[String],
    actions: &[ProjectAction],
) -> String {
    let mut out = String::new();
    out.push_str("# DevHelper project configuration\n");
    out.push_str("# Customize how this project starts locally on macOS and Windows.\n\n");
    out.push_str(&format!("name = {}\n", toml_quote(project_name)));
    if let Some(desc) = description.filter(|d| !d.trim().is_empty()) {
        out.push_str(&format!("description = {}\n", toml_quote(desc)));
    }
    if !stacks.is_empty() {
        let tags: Vec<String> = stacks.iter().map(|s| toml_quote(s)).collect();
        out.push_str(&format!("tags = [{}]\n", tags.join(", ")));
    }
    out.push_str("include_detected = false\n");

    if actions.is_empty() {
        out.push_str("\n[[actions]]\n");
        out.push_str("id = \"dev\"\n");
        out.push_str("name = \"Start Dev\"\n");
        out.push_str("kind = \"dev\"\n");
        out.push_str("primary = true\n");
        out.push_str("command = \"echo \\\"Configure your start command in devhelper.toml\\\"\"\n");
        out.push_str("# macos = \"...\"\n");
        out.push_str("# windows = \"...\"\n");
        out.push_str("# cwd = \".\"\n");
        out.push_str("# url = \"http://localhost:3000\"\n");
        return out;
    }

    for action in actions {
        out.push_str("\n[[actions]]\n");
        out.push_str(&format!("id = {}\n", toml_quote(&action.id)));
        out.push_str(&format!("name = {}\n", toml_quote(&action.name)));
        if let Some(desc) = &action.description {
            out.push_str(&format!("description = {}\n", toml_quote(desc)));
        }
        let kind_str = match action.kind {
            ActionKind::Dev => "dev",
            ActionKind::Build => "build",
            ActionKind::Test => "test",
            ActionKind::Tool => "tool",
        };
        out.push_str(&format!("kind = \"{}\"\n", kind_str));
        if action.primary {
            out.push_str("primary = true\n");
        }
        if let Some(cmd) = &action.command {
            out.push_str(&format!("command = {}\n", toml_quote(cmd)));
        }
        if let Some(mac) = &action.macos {
            out.push_str(&format!("macos = {}\n", toml_quote(mac)));
        }
        if let Some(win) = &action.windows {
            out.push_str(&format!("windows = {}\n", toml_quote(win)));
        }
        if let Some(cwd) = &action.cwd {
            out.push_str(&format!("cwd = {}\n", toml_quote(cwd)));
        }
        if let Some(url) = &action.url {
            out.push_str(&format!("url = {}\n", toml_quote(url)));
        }
        if !action.env.is_empty() {
            out.push_str("[actions.env]\n");
            let mut keys: Vec<&String> = action.env.keys().collect();
            keys.sort();
            for k in keys {
                if let Some(v) = action.env.get(k) {
                    out.push_str(&format!("{} = {}\n", k, toml_quote(v)));
                }
            }
        }
    }

    out
}

fn toml_quote(s: &str) -> String {
    let escaped = s
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
        .replace('\t', "\\t");
    format!("\"{escaped}\"")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_devhelper_toml() {
        let raw = r#"
name = "Demo App"
description = "Cross-platform test"
tags = ["rust", "node"]
include_detected = true

[[actions]]
id = "dev"
name = "Run Dev"
command = "npm run dev"
macos = "npm run dev:mac"
windows = "npm run dev:win"
url = "http://localhost:5173"
primary = true
[actions.env]
PORT = "5173"
"#;
        let parsed: DevHelperConfig = toml::from_str(raw).expect("valid toml");
        assert_eq!(parsed.name.as_deref(), Some("Demo App"));
        assert!(parsed.include_detected);
        assert_eq!(parsed.actions.len(), 1);
        let action = parsed.actions[0].clone().into_project_action().unwrap();
        assert_eq!(action.id, "dev");
        assert!(action.primary);
        assert_eq!(action.env.get("PORT").map(|s| s.as_str()), Some("5173"));
    }
}
