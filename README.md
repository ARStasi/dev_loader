# DevHelper

A fast, modern, cross-platform (**macOS & Windows**) desktop utility built with **Tauri v2 (Rust backend + React/TypeScript/Tailwind UI)** to discover, organize, launch, and monitor all your local software projects in one place.

Built for developers working across multiple languages and stacks (**Rust, Go, Node, Electron, Tauri, Python, Docker, Make/Just**) who don't want to remember the exact command to start each local app.

## Key Features

- **Zero-Config Auto-Detection**: Point DevHelper at one or more project folders (e.g. `~/projects`) and it automatically detects:
  - **Node / Web / Electron / Tauri** (`package.json` with automatic `bun` / `pnpm` / `yarn` / `npm` detection)
  - **Rust** (`Cargo.toml` binaries & workspaces)
  - **Go** (`go.mod`, root `main.go`, and `cmd/*/main.go`)
  - **Python** (`pyproject.toml`, `uv`, `poetry`, `.venv`, Django, FastAPI/Uvicorn, `app.py`/`main.py`)
  - **Task Runners & Containers** (`justfile`, `Makefile`, `docker-compose.yml`)
- **Cross-Platform `devhelper.toml` Overrides**: Drop an optional `devhelper.toml` in any project root (or click **Create devhelper.toml** inside DevHelper) to define custom run targets, OS-specific `macos` / `windows` commands, working directories (`cwd`), environment variables, and local URLs.
- **Built-In AI Agent Skill (`SKILL.md`)**: Ships with [`skills/devhelper-config/SKILL.md`](skills/devhelper-config/SKILL.md) and a one-click installer inside the app (`~/.agents/skills`, `~/.claude/skills`, or per-repo) so coding agents (Claude Code, Codex, Antigravity, Cursor, etc.) can inspect any repository and generate an accurate `devhelper.toml` for both macOS and Windows.
- **Native Process Management & Live Console**:
  - Runs commands in your full login shell on macOS (so Homebrew, Cargo, nvm, uv, Go PATHs work even when launched as a GUI app) and cleanly without console flashes on Windows.
  - Cleanly stops entire process trees (`SIGTERM`/`SIGKILL` on process group on macOS; `taskkill /F /T` on Windows) and cleans up all running apps on exit.
  - Streams live ANSI-colored logs with search, follow-scroll, copy, and automatic `http://localhost:...` URL detection.
- **Menubar / System Tray Quick-Switcher**: Launch favorite/recent apps or stop running services right from your macOS menubar or Windows system tray, with optional close-to-tray background mode.

## Running Locally

### Prerequisites
- **Node.js** (v18+)
- **Rust** (`rustup` / `cargo`)
- **macOS**: Xcode Command Line Tools (`xcode-select --install`)
- **Windows**: Visual Studio C++ Build Tools & WebView2 (pre-installed on Windows 10/11)

### Development
```bash
npm install
npm run tauri dev
```

### Production Build (macOS `.app`/`.dmg` or Windows `.msi`/`.exe`)
```bash
npm run tauri build
```

## `devhelper.toml` Format

```toml
name = "My App"
description = "Local API + Web frontend"
tags = ["go", "node"]
include_detected = false

[[actions]]
id = "dev"
name = "Start Dev Server"
kind = "dev" # "dev" | "build" | "test" | "tool"
primary = true
command = "npm run dev"
# Optional OS-specific overrides:
# macos = "./scripts/dev.sh"
# windows = "powershell -ExecutionPolicy Bypass -File scripts\\dev.ps1"
cwd = "."
url = "http://localhost:5173"

[actions.env]
NODE_ENV = "development"
```

## Using the AI Agent Skill

Click **AI Agent Skill** in the DevHelper sidebar to install `devhelper-config/SKILL.md` globally (`~/.agents/skills` or `~/.claude/skills`) or into any project repo. Then ask your coding agent inside any project:

> Use the devhelper-config skill to inspect this repository and generate or update a cross-platform devhelper.toml in the project root with accurate local start, test, and build commands for macOS and Windows.
