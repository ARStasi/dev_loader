---
name: devhelper-config
description: Inspect a local software project (Node, Electron, Tauri, Rust, Go, Python, Docker, monorepo, etc.) and create or update a cross-platform `devhelper.toml` file so the DevHelper desktop utility can launch, stop, and preview it locally on macOS and Windows.
---

# DevHelper Project Configuration Skill

Use this skill whenever a user asks to make a repository work smoothly with **DevHelper** (or asks to generate, fix, or update `devhelper.toml`).

## Goal

Inspect the repository carefully, figure out the **exact** commands required to run and test the project locally on **macOS** and **Windows**, and write a clean, accurate `devhelper.toml` in the repository root.

## Step 1: Inspect the Repository

Check the project root (and immediate workspace subdirectories if it is a monorepo) for:
- **Node / Web / Electron / Tauri**: `package.json`, lockfiles (`bun.lock`, `pnpm-lock.yaml`, `yarn.lock`, `package-lock.json`), `src-tauri/tauri.conf.json`, Electron entrypoints
- **Rust**: `Cargo.toml` (check for `[[bin]]`, workspace members, Tauri, or `trunk`/`dx` web runners)
- **Go**: `go.mod`, `main.go`, `cmd/*/main.go`, `air.toml`
- **Python**: `pyproject.toml`, `uv.lock`, `poetry.lock`, `requirements.txt`, `manage.py`, `app.py`, `main.py`, `.venv`
- **Task Runners & Containers**: `justfile`, `Makefile`, `Taskfile.yml`, `docker-compose.yml` / `compose.yml`
- **Docs & Env**: `README.md`, `.env.example` (note required env vars, default ports, or setup steps)

Do **not** guess commands without checking the files first. Verify the exact package manager, binary target, or entrypoint.

## Step 2: Write `devhelper.toml`

Create or update `devhelper.toml` in the project root using the schema below:

```toml
# Human-friendly display name (optional; defaults to folder name)
name = "My Project"

# Short one-line description shown in DevHelper (optional)
description = "Local API + React frontend"

# Stack/category tags shown as badges (optional)
# Common values: "rust", "go", "node", "electron", "tauri", "python", "web", "docker"
tags = ["node", "rust"]

# Set true to keep DevHelper's auto-detected actions alongside these custom actions.
# Default is false when [[actions]] is present.
include_detected = false

[[actions]]
id = "dev"                         # Unique slug within this file (required)
name = "Start Dev App"             # Button label in DevHelper (required)
description = "Starts local dev server with hot reload"
kind = "dev"                       # "dev" | "build" | "test" | "tool"
primary = true                     # Mark ONE action as primary for quick-launch & tray

# Default command used on all OSes unless overridden by `macos` or `windows`
command = "npm run dev"

# Optional OS-specific overrides (use whenever macOS and Windows differ!)
# macos = "./scripts/dev.sh"
# windows = "powershell -ExecutionPolicy Bypass -File scripts\\dev.ps1"

# Optional working directory relative to repo root (great for monorepos)
cwd = "."

# Optional URL shown as a one-click "Open" button when running
url = "http://localhost:3000"

# Optional environment variables injected when running this action
[actions.env]
NODE_ENV = "development"
```

## Cross-Platform Guidelines (macOS & Windows)

1. **Prefer portable commands** (`npm run dev`, `pnpm dev`, `cargo run`, `go run ./cmd/server`, `uv run fastapi dev`) in `command`.
2. **Avoid POSIX-only syntax in `command`**:
   - Never write `FOO=bar npm start` in `command` (fails in Windows `cmd.exe`). Put `FOO = "bar"` in `[actions.env]` instead!
   - Never rely on `./.venv/bin/python` in `command`. Either use `uv run ...` / `poetry run ...`, or provide explicit `macos` and `windows` overrides:
     ```toml
     macos = ".venv/bin/python app.py"
     windows = ".venv\\Scripts\\python.exe app.py"
     ```
   - Avoid `&&` chains with Unix-only tools (`rm -rf`, `export`, `cp`). Use OS overrides if shell-specific commands are unavoidable.
3. **Always pick a clear `primary = true` action** — the single command the developer reaches for 90% of the time when they want to launch and test the app locally.
4. **Add 1–4 high-value actions** rather than dumping every script:
   - Primary local dev/run action (`kind = "dev"`, `primary = true`)
   - Secondary service/target if multi-part (e.g., `api` and `web`, or `desktop` and `web`)
   - Optional `test` or `build` action (`kind = "test"` / `kind = "build"`)
   - Optional `setup` / `install` action (`kind = "tool"`) if first-time dependency install is non-obvious
5. **Include `url`** whenever the app serves a known local HTTP URL (e.g., `http://localhost:5173`, `http://127.0.0.1:8000`).

## Step 3: Validate

Before finishing:
- Confirm the TOML syntax is valid (no duplicate action `id`s, valid quoting for Windows backslashes like `\\`).
- Confirm every referenced script, Cargo binary, Go package path, Python file, and relative `cwd` actually exists in the repository.
- Briefly summarize the configured actions for the user.
