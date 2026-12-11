use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub workspace_dirs: Vec<String>,
    #[serde(default)]
    pub favorites: Vec<String>,
    #[serde(default)]
    pub recent_runs: HashMap<String, u64>,
    #[serde(default = "default_true")]
    pub tray_enabled: bool,
    #[serde(default)]
    pub close_to_tray: bool,
    #[serde(default = "default_scan_depth")]
    pub scan_depth: u8,
}

fn default_true() -> bool {
    true
}

fn default_scan_depth() -> u8 {
    1
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            workspace_dirs: Vec::new(),
            favorites: Vec::new(),
            recent_runs: HashMap::new(),
            tray_enabled: true,
            close_to_tray: false,
            scan_depth: 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ActionKind {
    Dev,
    Build,
    Test,
    Tool,
}

impl Default for ActionKind {
    fn default() -> Self {
        ActionKind::Dev
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ActionSource {
    Config,
    Detected,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAction {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub command: Option<String>,
    pub macos: Option<String>,
    pub windows: Option<String>,
    pub resolved_command: String,
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub url: Option<String>,
    #[serde(default)]
    pub ports: Vec<u16>,
    #[serde(default)]
    pub kind: ActionKind,
    #[serde(default)]
    pub primary: bool,
    pub source: ActionSource,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub workspace_dir: String,
    pub description: Option<String>,
    pub stacks: Vec<String>,
    pub tags: Vec<String>,
    pub git_branch: Option<String>,
    pub has_config: bool,
    pub config_path: Option<String>,
    pub config_error: Option<String>,
    pub actions: Vec<ProjectAction>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ProcessStatus {
    Running,
    Stopped,
    Exited,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    pub seq: u64,
    pub timestamp: u64,
    pub stream: String, // "stdout" | "stderr" | "system"
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedPortConflict {
    pub port: Option<u16>,
    pub message: String,
    pub detected_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessStateSnapshot {
    pub key: String,
    pub project_path: String,
    pub project_name: String,
    pub action_id: String,
    pub action_name: String,
    pub command: String,
    pub status: ProcessStatus,
    pub pid: Option<u32>,
    pub exit_code: Option<i32>,
    pub started_at: u64,
    pub ended_at: Option<u64>,
    pub detected_urls: Vec<String>,
    pub port_conflict: Option<DetectedPortConflict>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessLogEvent {
    pub key: String,
    pub line: LogLine,
    pub detected_url: Option<String>,
    pub port_conflict: Option<DetectedPortConflict>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListeningPort {
    pub port: u16,
    pub address: String,
    pub pid: u32,
    pub process_name: String,
    pub command_line: Option<String>,
    pub managed_process_key: Option<String>,
    pub managed_project_path: Option<String>,
    pub managed_project_name: Option<String>,
    pub managed_action_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PortOwnerRef {
    pub project_path: String,
    pub project_name: String,
    pub action_id: String,
    pub action_name: String,
    pub process_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PortConflictKind {
    OccupiedByApp,
    OccupiedByExternal,
    RuntimeBindError,
    SharedConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ConflictSeverity {
    Error,
    Warning,
    Info,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortConflict {
    pub id: String,
    pub port: Option<u16>,
    pub kind: PortConflictKind,
    pub severity: ConflictSeverity,
    pub project_path: String,
    pub project_name: String,
    pub action_id: String,
    pub action_name: String,
    pub process_key: String,
    pub summary: String,
    pub blocker_pid: Option<u32>,
    pub blocker_name: Option<String>,
    pub blocker_command: Option<String>,
    pub blocker_process_key: Option<String>,
    pub blocker_project_path: Option<String>,
    pub blocker_project_name: Option<String>,
    pub blocker_action_name: Option<String>,
    pub shared_with: Vec<PortOwnerRef>,
    pub error_line: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortStatusReport {
    pub listening_ports: Vec<ListeningPort>,
    pub conflicts: Vec<PortConflict>,
    pub scanned_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInstallResult {
    pub path: String,
    pub target_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedWorkspace {
    pub path: String,
    pub label: String,
    pub project_count_hint: usize,
}
