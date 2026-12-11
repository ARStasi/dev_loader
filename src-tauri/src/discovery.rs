use crate::config::{load_project_config, resolve_command_for_os};
use crate::models::{ActionKind, ActionSource, ProjectAction, ProjectInfo};
use crate::ports::{
    detect_docker_compose_ports, detect_tauri_dev_url, detect_vite_config_port,
    extract_ports_from_action, extract_ports_from_command,
};
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

const IGNORED_DIRS: &[&str] = &[
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    ".next",
    ".nuxt",
    ".venv",
    "venv",
    "__pycache__",
    ".idea",
    ".vscode",
    "vendor",
    ".cargo",
];

pub fn scan_workspaces(workspace_dirs: &[String], scan_depth: u8) -> Vec<ProjectInfo> {
    let depth = scan_depth.clamp(1, 3);
    let mut projects = Vec::new();
    let mut seen_paths = HashSet::new();

    for workspace_str in workspace_dirs {
        let workspace_path = PathBuf::from(workspace_str);
        if !workspace_path.is_dir() {
            continue;
        }

        // Check if the user added a single project folder directly
        if is_project_directory(&workspace_path) {
            let canonical = fs::canonicalize(&workspace_path).unwrap_or(workspace_path.clone());
            let key = canonical.to_string_lossy().to_string();
            if seen_paths.insert(key) {
                if let Some(proj) = inspect_project(&canonical, workspace_str) {
                    projects.push(proj);
                }
            }
            continue;
        }

        collect_projects_recursive(
            &workspace_path,
            workspace_str,
            depth,
            &mut seen_paths,
            &mut projects,
        );
    }

    projects.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    projects
}

fn collect_projects_recursive(
    dir: &Path,
    workspace_root: &str,
    remaining_depth: u8,
    seen_paths: &mut HashSet<String>,
    out: &mut Vec<ProjectInfo>,
) {
    if remaining_depth == 0 {
        return;
    }

    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }

        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || IGNORED_DIRS.contains(&name.as_str()) {
            continue;
        }

        if is_project_directory(&path) {
            let canonical = fs::canonicalize(&path).unwrap_or(path);
            let key = canonical.to_string_lossy().to_string();
            if seen_paths.insert(key) {
                if let Some(proj) = inspect_project(&canonical, workspace_root) {
                    out.push(proj);
                }
            }
        } else if remaining_depth > 1 {
            collect_projects_recursive(
                &path,
                workspace_root,
                remaining_depth - 1,
                seen_paths,
                out,
            );
        }
    }
}

pub fn is_project_directory(dir: &Path) -> bool {
    let markers = [
        "devhelper.toml",
        ".devhelper.toml",
        "package.json",
        "Cargo.toml",
        "go.mod",
        "pyproject.toml",
        "requirements.txt",
        "manage.py",
        "justfile",
        "Justfile",
        "Makefile",
        "docker-compose.yml",
        "docker-compose.yaml",
        "compose.yml",
        "compose.yaml",
    ];
    markers.iter().any(|m| dir.join(m).exists())
}

pub fn inspect_project(project_dir: &Path, workspace_dir: &str) -> Option<ProjectInfo> {
    let folder_name = project_dir
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| project_dir.to_string_lossy().to_string());

    let mut stacks = Vec::new();
    let mut detected_actions = Vec::new();
    let mut detected_description: Option<String> = None;

    detect_node_project(
        project_dir,
        &mut stacks,
        &mut detected_actions,
        &mut detected_description,
    );
    detect_rust_project(
        project_dir,
        &mut stacks,
        &mut detected_actions,
        &mut detected_description,
    );
    detect_go_project(project_dir, &mut stacks, &mut detected_actions);
    detect_python_project(
        project_dir,
        &mut stacks,
        &mut detected_actions,
        &mut detected_description,
    );
    detect_task_runners(project_dir, &mut stacks, &mut detected_actions);
    detect_docker_compose(project_dir, &mut stacks, &mut detected_actions);

    // Ensure at least one detected action is marked primary if any exist
    if !detected_actions.is_empty() && !detected_actions.iter().any(|a| a.primary) {
        if let Some(first_dev) = detected_actions
            .iter_mut()
            .find(|a| a.kind == ActionKind::Dev)
        {
            first_dev.primary = true;
        } else if let Some(first) = detected_actions.first_mut() {
            first.primary = true;
        }
    }

    let mut name = folder_name;
    let mut description = detected_description;
    let mut tags = Vec::new();
    let mut has_config = false;
    let mut config_path: Option<String> = None;
    let mut config_error: Option<String> = None;
    let mut final_actions = detected_actions.clone();

    if let Some((cfg_path, cfg_result)) = load_project_config(project_dir) {
        has_config = true;
        config_path = Some(cfg_path.to_string_lossy().to_string());

        match cfg_result {
            Ok(cfg) => {
                if let Some(custom_name) = cfg.name.filter(|s| !s.trim().is_empty()) {
                    name = custom_name;
                }
                if let Some(custom_desc) = cfg.description.filter(|s| !s.trim().is_empty()) {
                    description = Some(custom_desc);
                }
                tags = cfg.tags;

                let mut custom_actions: Vec<ProjectAction> = cfg
                    .actions
                    .into_iter()
                    .filter_map(|a| a.into_project_action())
                    .collect();

                if !custom_actions.is_empty() {
                    if !custom_actions.iter().any(|a| a.primary) {
                        if let Some(first) = custom_actions.first_mut() {
                            first.primary = true;
                        }
                    }

                    if cfg.include_detected {
                        let existing_ids: HashSet<String> =
                            custom_actions.iter().map(|a| a.id.clone()).collect();
                        for mut det in detected_actions {
                            if !existing_ids.contains(&det.id) {
                                det.primary = false;
                                custom_actions.push(det);
                            }
                        }
                    }
                    final_actions = custom_actions;
                }
            }
            Err(err) => {
                config_error = Some(err);
            }
        }
    }

    // Deduplicate stacks preserving order
    let mut unique_stacks = Vec::new();
    for s in stacks {
        if !unique_stacks.contains(&s) {
            unique_stacks.push(s);
        }
    }

    let git_branch = read_git_branch(project_dir);
    let path_str = project_dir.to_string_lossy().to_string();

    Some(ProjectInfo {
        id: path_str.clone(),
        name,
        path: path_str,
        workspace_dir: workspace_dir.to_string(),
        description,
        stacks: unique_stacks,
        tags,
        git_branch,
        has_config,
        config_path,
        config_error,
        actions: final_actions,
    })
}

fn push_action(
    actions: &mut Vec<ProjectAction>,
    id: impl Into<String>,
    name: impl Into<String>,
    description: Option<String>,
    command: Option<String>,
    macos: Option<String>,
    windows: Option<String>,
    url: Option<String>,
    kind: ActionKind,
    primary: bool,
) {
    push_action_with_ports(
        actions,
        id,
        name,
        description,
        command,
        macos,
        windows,
        url,
        Vec::new(),
        kind,
        primary,
    );
}

#[allow(clippy::too_many_arguments)]
fn push_action_with_ports(
    actions: &mut Vec<ProjectAction>,
    id: impl Into<String>,
    name: impl Into<String>,
    description: Option<String>,
    command: Option<String>,
    macos: Option<String>,
    windows: Option<String>,
    url: Option<String>,
    explicit_ports: Vec<u16>,
    kind: ActionKind,
    primary: bool,
) {
    let id = id.into();
    if actions.iter().any(|a| a.id == id) {
        return;
    }
    let Some(resolved) =
        resolve_command_for_os(command.as_deref(), macos.as_deref(), windows.as_deref())
    else {
        return;
    };

    let env = HashMap::new();
    let ports = extract_ports_from_action(
        url.as_deref(),
        &env,
        &resolved,
        description.as_deref(),
        &kind,
        &explicit_ports,
    );

    actions.push(ProjectAction {
        id,
        name: name.into(),
        description,
        command,
        macos,
        windows,
        resolved_command: resolved,
        cwd: None,
        env,
        url,
        ports,
        kind,
        primary,
        source: ActionSource::Detected,
    });
}

fn detect_node_project(
    dir: &Path,
    stacks: &mut Vec<String>,
    actions: &mut Vec<ProjectAction>,
    description: &mut Option<String>,
) {
    let pkg_path = dir.join("package.json");
    let Ok(raw) = fs::read_to_string(&pkg_path) else {
        return;
    };
    let Ok(json) = serde_json::from_str::<Value>(&raw) else {
        return;
    };

    if description.is_none() {
        if let Some(desc) = json
            .get("description")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            *description = Some(desc.to_string());
        }
    }

    let pm = if dir.join("bun.lock").exists() || dir.join("bun.lockb").exists() {
        "bun"
    } else if dir.join("pnpm-lock.yaml").exists() {
        "pnpm"
    } else if dir.join("yarn.lock").exists() {
        "yarn"
    } else {
        "npm"
    };

    let has_dep = |dep: &str| -> bool {
        json.get("dependencies")
            .and_then(|d| d.get(dep))
            .is_some()
            || json
                .get("devDependencies")
                .and_then(|d| d.get(dep))
                .is_some()
    };

    let is_electron = has_dep("electron") || has_dep("electron-vite") || has_dep("electron-builder");
    let is_tauri =
        dir.join("src-tauri").join("Cargo.toml").exists() || has_dep("@tauri-apps/cli") || has_dep("@tauri-apps/api");
    let is_next = has_dep("next");
    let is_vite = has_dep("vite");

    if is_tauri {
        stacks.push("tauri".to_string());
    }
    if is_electron {
        stacks.push("electron".to_string());
    }
    if is_next {
        stacks.push("nextjs".to_string());
    } else if is_vite {
        stacks.push("vite".to_string());
    }
    stacks.push("node".to_string());

    let run_script = |script: &str| -> String {
        match pm {
            "npm" => format!("npm run {script}"),
            "yarn" => format!("yarn {script}"),
            "pnpm" => format!("pnpm {script}"),
            "bun" => format!("bun run {script}"),
            _ => format!("npm run {script}"),
        }
    };

    let Some(scripts) = json.get("scripts").and_then(|v| v.as_object()) else {
        return;
    };

    let mut primary_assigned = false;

    let vite_config_port = if is_vite {
        detect_vite_config_port(dir)
    } else {
        None
    };
    let tauri_dev_url = if is_tauri {
        detect_tauri_dev_url(dir)
    } else {
        None
    };

    // Special priority for Tauri desktop apps
    if is_tauri && scripts.contains_key("tauri") {
        let cmd = match pm {
            "npm" => "npm run tauri dev".to_string(),
            "pnpm" => "pnpm tauri dev".to_string(),
            "yarn" => "yarn tauri dev".to_string(),
            "bun" => "bun run tauri dev".to_string(),
            _ => "npm run tauri dev".to_string(),
        };
        let extra_ports = vite_config_port.into_iter().collect();
        push_action_with_ports(
            actions,
            "tauri-dev",
            "Tauri Desktop Dev",
            Some("Launches native Tauri desktop app with hot reload".to_string()),
            Some(cmd),
            None,
            None,
            tauri_dev_url.clone(),
            extra_ports,
            ActionKind::Dev,
            true,
        );
        primary_assigned = true;
    }

    // Priority dev/start script candidates
    let dev_candidates = [
        ("electron:dev", "Electron Dev"),
        ("dev:electron", "Electron Dev"),
        ("dev", "Start Dev"),
        ("start:dev", "Start Dev"),
        ("serve", "Serve"),
        ("start", "Start App"),
        ("preview", "Preview Build"),
    ];

    for (script_key, label) in dev_candidates {
        if let Some(script_val) = scripts.get(script_key).and_then(|v| v.as_str()) {
            let script_ports = extract_ports_from_command(script_val);
            let guessed_url = if !script_ports.is_empty() {
                Some(format!("http://localhost:{}", script_ports[0]))
            } else if is_electron && script_key.contains("electron") {
                None
            } else if is_next && script_key == "dev" {
                Some("http://localhost:3000".to_string())
            } else if is_vite && script_key == "dev" {
                let port = vite_config_port.unwrap_or(5173);
                Some(format!("http://localhost:{port}"))
            } else {
                None
            };

            let is_primary = !primary_assigned;
            if is_primary {
                primary_assigned = true;
            }

            push_action(
                actions,
                format!("npm-{script_key}"),
                label,
                Some(script_val.to_string()),
                Some(run_script(script_key)),
                None,
                None,
                guessed_url,
                ActionKind::Dev,
                is_primary,
            );
        }
    }

    if let Some(script_val) = scripts.get("build").and_then(|v| v.as_str()) {
        push_action(
            actions,
            "npm-build",
            "Build",
            Some(script_val.to_string()),
            Some(run_script("build")),
            None,
            None,
            None,
            ActionKind::Build,
            false,
        );
    }

    if let Some(script_val) = scripts.get("test").and_then(|v| v.as_str()) {
        if !script_val.contains("no test specified") {
            push_action(
                actions,
                "npm-test",
                "Run Tests",
                Some(script_val.to_string()),
                Some(run_script("test")),
                None,
                None,
                None,
                ActionKind::Test,
                false,
            );
        }
    }
}

fn detect_rust_project(
    dir: &Path,
    stacks: &mut Vec<String>,
    actions: &mut Vec<ProjectAction>,
    description: &mut Option<String>,
) {
    let cargo_path = dir.join("Cargo.toml");
    let Ok(raw) = fs::read_to_string(&cargo_path) else {
        // Also note if src-tauri/Cargo.toml exists
        if dir.join("src-tauri").join("Cargo.toml").exists() {
            stacks.push("rust".to_string());
        }
        return;
    };

    stacks.push("rust".to_string());

    if let Ok(parsed) = raw.parse::<toml::Value>() {
        if description.is_none() {
            if let Some(desc) = parsed
                .get("package")
                .and_then(|p| p.get("description"))
                .and_then(|d| d.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
            {
                *description = Some(desc.to_string());
            }
        }
    }

    let has_bin = dir.join("src").join("main.rs").exists() || raw.contains("[[bin]]");
    let has_primary = actions.iter().any(|a| a.primary);

    if has_bin {
        push_action(
            actions,
            "cargo-run",
            "Cargo Run",
            Some("Compile and run Rust binary locally".to_string()),
            Some("cargo run".to_string()),
            None,
            None,
            None,
            ActionKind::Dev,
            !has_primary,
        );
    } else if raw.contains("[workspace]") {
        push_action(
            actions,
            "cargo-run",
            "Cargo Run",
            Some("Run default Rust workspace binary".to_string()),
            Some("cargo run".to_string()),
            None,
            None,
            None,
            ActionKind::Dev,
            !has_primary,
        );
    }

    push_action(
        actions,
        "cargo-test",
        "Cargo Test",
        Some("Run Rust unit & integration tests".to_string()),
        Some("cargo test".to_string()),
        None,
        None,
        None,
        ActionKind::Test,
        false,
    );

    push_action(
        actions,
        "cargo-build",
        "Cargo Build (Release)",
        Some("Build optimized release binary".to_string()),
        Some("cargo build --release".to_string()),
        None,
        None,
        None,
        ActionKind::Build,
        false,
    );
}

fn detect_go_project(dir: &Path, stacks: &mut Vec<String>, actions: &mut Vec<ProjectAction>) {
    if !dir.join("go.mod").exists() {
        return;
    }

    stacks.push("go".to_string());
    let mut has_primary = actions.iter().any(|a| a.primary);

    if dir.join("main.go").exists() {
        push_action(
            actions,
            "go-run",
            "Go Run",
            Some("Run Go entrypoint in project root".to_string()),
            Some("go run .".to_string()),
            None,
            None,
            None,
            ActionKind::Dev,
            !has_primary,
        );
    } else if let Ok(entries) = fs::read_dir(dir.join("cmd")) {
        for entry in entries.flatten() {
            let sub = entry.path();
            if sub.is_dir() && sub.join("main.go").exists() {
                let cmd_name = entry.file_name().to_string_lossy().to_string();
                push_action(
                    actions,
                    format!("go-run-{cmd_name}"),
                    format!("Go Run ({cmd_name})"),
                    Some(format!("Run ./cmd/{cmd_name}")),
                    Some(format!("go run ./cmd/{cmd_name}")),
                    None,
                    None,
                    None,
                    ActionKind::Dev,
                    !has_primary,
                );
                has_primary = true;
            }
        }
    }

    push_action(
        actions,
        "go-test",
        "Go Test",
        Some("Run all Go package tests".to_string()),
        Some("go test ./...".to_string()),
        None,
        None,
        None,
        ActionKind::Test,
        false,
    );
}

fn detect_python_project(
    dir: &Path,
    stacks: &mut Vec<String>,
    actions: &mut Vec<ProjectAction>,
    description: &mut Option<String>,
) {
    let has_pyproject = dir.join("pyproject.toml").exists();
    let has_reqs = dir.join("requirements.txt").exists();
    let has_manage = dir.join("manage.py").exists();

    if !has_pyproject && !has_reqs && !has_manage {
        return;
    }

    stacks.push("python".to_string());

    let pyproject_raw = fs::read_to_string(dir.join("pyproject.toml")).unwrap_or_default();
    if description.is_none() && !pyproject_raw.is_empty() {
        if let Ok(parsed) = pyproject_raw.parse::<toml::Value>() {
            if let Some(desc) = parsed
                .get("project")
                .and_then(|p| p.get("description"))
                .and_then(|d| d.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
            {
                *description = Some(desc.to_string());
            }
        }
    }

    let use_uv = dir.join("uv.lock").exists() || pyproject_raw.contains("[tool.uv]");
    let use_poetry = dir.join("poetry.lock").exists() || pyproject_raw.contains("[tool.poetry]");
    let has_venv = dir.join(".venv").exists();
    let has_primary = actions.iter().any(|a| a.primary);

    let make_py_cmd = |args: &str| -> (Option<String>, Option<String>, Option<String>) {
        if use_uv {
            (Some(format!("uv run {args}")), None, None)
        } else if use_poetry {
            (Some(format!("poetry run {args}")), None, None)
        } else if has_venv {
            (
                None,
                Some(format!(".venv/bin/python {args}")),
                Some(format!(".venv\\Scripts\\python.exe {args}")),
            )
        } else {
            (
                Some(format!("python3 {args}")),
                Some(format!("python3 {args}")),
                Some(format!("python {args}")),
            )
        }
    };

    if has_manage {
        let (cmd, mac, win) = make_py_cmd("manage.py runserver");
        push_action(
            actions,
            "django-run",
            "Django Dev Server",
            Some("Start local Django development server".to_string()),
            cmd,
            mac,
            win,
            Some("http://127.0.0.1:8000".to_string()),
            ActionKind::Dev,
            !has_primary,
        );
    } else if pyproject_raw.contains("fastapi") || pyproject_raw.contains("uvicorn") {
        let entry = if dir.join("main.py").exists() {
            "main:app"
        } else if dir.join("app.py").exists() {
            "app:app"
        } else if dir.join("app").join("main.py").exists() {
            "app.main:app"
        } else {
            "main:app"
        };
        let (cmd, mac, win) = if use_uv {
            (
                Some(format!("uv run uvicorn {entry} --reload")),
                None,
                None,
            )
        } else if use_poetry {
            (
                Some(format!("poetry run uvicorn {entry} --reload")),
                None,
                None,
            )
        } else {
            make_py_cmd(&format!("-m uvicorn {entry} --reload"))
        };
        push_action(
            actions,
            "python-uvicorn",
            "Start API Server",
            Some(format!("Run FastAPI/Uvicorn ({entry})")),
            cmd,
            mac,
            win,
            Some("http://127.0.0.1:8000".to_string()),
            ActionKind::Dev,
            !has_primary,
        );
    } else if dir.join("app.py").exists() {
        let (cmd, mac, win) = make_py_cmd("app.py");
        push_action(
            actions,
            "python-app",
            "Run app.py",
            Some("Execute Python app.py".to_string()),
            cmd,
            mac,
            win,
            None,
            ActionKind::Dev,
            !has_primary,
        );
    } else if dir.join("main.py").exists() {
        let (cmd, mac, win) = make_py_cmd("main.py");
        push_action(
            actions,
            "python-main",
            "Run main.py",
            Some("Execute Python main.py".to_string()),
            cmd,
            mac,
            win,
            None,
            ActionKind::Dev,
            !has_primary,
        );
    }

    if pyproject_raw.contains("pytest") || dir.join("tests").is_dir() {
        let (cmd, mac, win) = if use_uv {
            (Some("uv run pytest".to_string()), None, None)
        } else if use_poetry {
            (Some("poetry run pytest".to_string()), None, None)
        } else {
            make_py_cmd("-m pytest")
        };
        push_action(
            actions,
            "python-test",
            "Run Pytest",
            Some("Run Python test suite".to_string()),
            cmd,
            mac,
            win,
            None,
            ActionKind::Test,
            false,
        );
    }
}

fn detect_task_runners(dir: &Path, stacks: &mut Vec<String>, actions: &mut Vec<ProjectAction>) {
    let target_re = Regex::new(r"^([a-zA-Z0-9_-]+)\s*:").ok();
    let wanted = ["dev", "run", "start", "serve", "local", "up"];

    for just_name in ["justfile", "Justfile"] {
        let path = dir.join(just_name);
        if let Ok(content) = fs::read_to_string(&path) {
            stacks.push("just".to_string());
            if let Some(re) = &target_re {
                for line in content.lines() {
                    if let Some(caps) = re.captures(line) {
                        let target = &caps[1];
                        if wanted.contains(&target) {
                            let has_primary = actions.iter().any(|a| a.primary);
                            push_action(
                                actions,
                                format!("just-{target}"),
                                format!("just {target}"),
                                Some(format!("Run '{target}' recipe from {just_name}")),
                                Some(format!("just {target}")),
                                None,
                                None,
                                None,
                                ActionKind::Dev,
                                !has_primary,
                            );
                        }
                    }
                }
            }
            break;
        }
    }

    let makefile = dir.join("Makefile");
    if let Ok(content) = fs::read_to_string(&makefile) {
        if let Some(re) = &target_re {
            for line in content.lines() {
                if let Some(caps) = re.captures(line) {
                    let target = &caps[1];
                    if wanted.contains(&target) {
                        let has_primary = actions.iter().any(|a| a.primary);
                        push_action(
                            actions,
                            format!("make-{target}"),
                            format!("make {target}"),
                            Some(format!("Run '{target}' target from Makefile")),
                            Some(format!("make {target}")),
                            None,
                            None,
                            None,
                            ActionKind::Dev,
                            !has_primary,
                        );
                    }
                }
            }
        }
    }
}

fn detect_docker_compose(dir: &Path, stacks: &mut Vec<String>, actions: &mut Vec<ProjectAction>) {
    let compose_files = [
        "docker-compose.yml",
        "docker-compose.yaml",
        "compose.yml",
        "compose.yaml",
    ];
    if compose_files.iter().any(|f| dir.join(f).exists()) {
        stacks.push("docker".to_string());
        let has_primary = actions.iter().any(|a| a.primary);
        let compose_ports = detect_docker_compose_ports(dir);
        push_action_with_ports(
            actions,
            "docker-compose-up",
            "Docker Compose Up",
            Some("Start services defined in Docker Compose".to_string()),
            Some("docker compose up".to_string()),
            None,
            None,
            None,
            compose_ports,
            ActionKind::Dev,
            !has_primary,
        );
    }
}

fn read_git_branch(dir: &Path) -> Option<String> {
    let head_path = dir.join(".git").join("HEAD");
    let content = fs::read_to_string(head_path).ok()?;
    let trimmed = content.trim();
    if let Some(branch) = trimmed.strip_prefix("ref: refs/heads/") {
        Some(branch.to_string())
    } else if trimmed.len() >= 7 {
        Some(trimmed[..7].to_string())
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("devhelper_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn detects_node_and_custom_toml() {
        let root = make_temp_dir("workspace");
        let node_app = root.join("web-app");
        fs::create_dir_all(&node_app).unwrap();
        fs::write(
            node_app.join("package.json"),
            r#"{"name":"web-app","dependencies":{"vite":"^6.0.0"},"scripts":{"dev":"vite","build":"vite build"}}"#,
        )
        .unwrap();

        let rust_app = root.join("cli-tool");
        fs::create_dir_all(rust_app.join("src")).unwrap();
        fs::write(
            rust_app.join("Cargo.toml"),
            "[package]\nname = \"cli-tool\"\nversion = \"0.1.0\"\n",
        )
        .unwrap();
        fs::write(rust_app.join("src").join("main.rs"), "fn main() {}").unwrap();

        let custom_app = root.join("custom-app");
        fs::create_dir_all(&custom_app).unwrap();
        fs::write(
            custom_app.join("devhelper.toml"),
            "name = \"Custom Service\"\n[[actions]]\nid = \"start\"\nname = \"Boot\"\ncommand = \"go run .\"\nprimary = true\n",
        )
        .unwrap();

        let found = scan_workspaces(&[root.to_string_lossy().to_string()], 1);
        assert_eq!(found.len(), 3);

        let web = found.iter().find(|p| p.name == "web-app").unwrap();
        assert!(web.stacks.contains(&"vite".to_string()));
        assert!(web.actions.iter().any(|a| a.resolved_command == "npm run dev" && a.primary));

        let cli = found.iter().find(|p| p.name == "cli-tool").unwrap();
        assert!(cli.stacks.contains(&"rust".to_string()));
        assert!(cli.actions.iter().any(|a| a.resolved_command == "cargo run" && a.primary));

        let custom = found.iter().find(|p| p.name == "Custom Service").unwrap();
        assert!(custom.has_config);
        assert_eq!(custom.actions.len(), 1);
        assert_eq!(custom.actions[0].resolved_command, "go run .");

        let _ = fs::remove_dir_all(&root);
    }
}
