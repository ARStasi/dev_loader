export interface AppSettings {
  workspaceDirs: string[];
  favorites: string[];
  recentRuns: Record<string, number>;
  trayEnabled: boolean;
  closeToTray: boolean;
  scanDepth: number;
}

export type ActionKind = "dev" | "build" | "test" | "tool";
export type ActionSource = "config" | "detected";

export interface ProjectAction {
  id: string;
  name: string;
  description?: string | null;
  command?: string | null;
  macos?: string | null;
  windows?: string | null;
  resolvedCommand: string;
  cwd?: string | null;
  env: Record<string, string>;
  url?: string | null;
  ports: number[];
  kind: ActionKind;
  primary: boolean;
  source: ActionSource;
}

export interface ProjectInfo {
  id: string;
  name: string;
  path: string;
  workspaceDir: string;
  description?: string | null;
  stacks: string[];
  tags: string[];
  gitBranch?: string | null;
  hasConfig: boolean;
  configPath?: string | null;
  configError?: string | null;
  actions: ProjectAction[];
}

export type ProcessStatus = "running" | "stopped" | "exited" | "failed";

export interface LogLine {
  seq: number;
  timestamp: number;
  stream: "stdout" | "stderr" | "system" | string;
  text: string;
}

export interface DetectedPortConflict {
  port?: number | null;
  message: string;
  detectedAt: number;
}

export interface ProcessStateSnapshot {
  key: string;
  projectPath: string;
  projectName: string;
  actionId: string;
  actionName: string;
  command: string;
  status: ProcessStatus;
  pid?: number | null;
  exitCode?: number | null;
  startedAt: number;
  endedAt?: number | null;
  detectedUrls: string[];
  portConflict?: DetectedPortConflict | null;
}

export interface ProcessLogEvent {
  key: string;
  line: LogLine;
  detectedUrl?: string | null;
  portConflict?: DetectedPortConflict | null;
}

export interface ListeningPort {
  port: number;
  address: string;
  pid: number;
  processName: string;
  commandLine?: string | null;
  managedProcessKey?: string | null;
  managedProjectPath?: string | null;
  managedProjectName?: string | null;
  managedActionName?: string | null;
}

export interface PortOwnerRef {
  projectPath: string;
  projectName: string;
  actionId: string;
  actionName: string;
  processKey: string;
}

export type PortConflictKind =
  | "occupied_by_app"
  | "occupied_by_external"
  | "runtime_bind_error"
  | "shared_config";

export type ConflictSeverity = "error" | "warning" | "info";

export interface PortConflict {
  id: string;
  port?: number | null;
  kind: PortConflictKind;
  severity: ConflictSeverity;
  projectPath: string;
  projectName: string;
  actionId: string;
  actionName: string;
  processKey: string;
  summary: string;
  blockerPid?: number | null;
  blockerName?: string | null;
  blockerCommand?: string | null;
  blockerProcessKey?: string | null;
  blockerProjectPath?: string | null;
  blockerProjectName?: string | null;
  blockerActionName?: string | null;
  sharedWith: PortOwnerRef[];
  errorLine?: string | null;
}

export interface PortStatusReport {
  listeningPorts: ListeningPort[];
  conflicts: PortConflict[];
  scannedAt: number;
}

export function isActivePortConflict(conflict: PortConflict): boolean {
  return conflict.kind !== "shared_config";
}

export interface SkillInstallResult {
  path: string;
  targetLabel: string;
}

export interface SuggestedWorkspace {
  path: string;
  label: string;
  projectCountHint: number;
}

export function makeProcessKey(projectPath: string, actionId: string): string {
  return `${projectPath}::${actionId}`;
}

export const STACK_STYLES: Record<
  string,
  { label: string; bg: string; text: string; border: string }
> = {
  rust: {
    label: "Rust",
    bg: "bg-orange-500/12",
    text: "text-orange-300",
    border: "border-orange-500/25",
  },
  tauri: {
    label: "Tauri",
    bg: "bg-amber-500/12",
    text: "text-amber-300",
    border: "border-amber-500/25",
  },
  go: {
    label: "Go",
    bg: "bg-cyan-500/12",
    text: "text-cyan-300",
    border: "border-cyan-500/25",
  },
  electron: {
    label: "Electron",
    bg: "bg-sky-500/12",
    text: "text-sky-300",
    border: "border-sky-500/25",
  },
  node: {
    label: "Node",
    bg: "bg-emerald-500/12",
    text: "text-emerald-300",
    border: "border-emerald-500/25",
  },
  nextjs: {
    label: "Next.js",
    bg: "bg-zinc-400/12",
    text: "text-zinc-200",
    border: "border-zinc-400/25",
  },
  vite: {
    label: "Vite",
    bg: "bg-violet-500/12",
    text: "text-violet-300",
    border: "border-violet-500/25",
  },
  python: {
    label: "Python",
    bg: "bg-blue-500/12",
    text: "text-blue-300",
    border: "border-blue-500/25",
  },
  docker: {
    label: "Docker",
    bg: "bg-indigo-500/12",
    text: "text-indigo-300",
    border: "border-indigo-500/25",
  },
  just: {
    label: "Just",
    bg: "bg-fuchsia-500/12",
    text: "text-fuchsia-300",
    border: "border-fuchsia-500/25",
  },
};

export function getStackStyle(stack: string) {
  const key = stack.toLowerCase();
  return (
    STACK_STYLES[key] ?? {
      label: stack,
      bg: "bg-slate-500/15",
      text: "text-slate-300",
      border: "border-slate-500/25",
    }
  );
}
