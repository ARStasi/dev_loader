import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import type {
  AppSettings,
  LogLine,
  PortStatusReport,
  ProcessStateSnapshot,
  ProjectInfo,
  SkillInstallResult,
  SuggestedWorkspace,
} from "../types";

export const api = {
  getPlatform: () => invoke<string>("get_platform"),
  getSettings: () => invoke<AppSettings>("get_settings"),
  getSuggestedWorkspaces: () =>
    invoke<SuggestedWorkspace[]>("get_suggested_workspaces"),
  updateSettings: (newSettings: AppSettings) =>
    invoke<AppSettings>("update_settings", { newSettings }),
  addWorkspaceDir: (dir: string) =>
    invoke<ProjectInfo[]>("add_workspace_dir", { dir }),
  removeWorkspaceDir: (dir: string) =>
    invoke<ProjectInfo[]>("remove_workspace_dir", { dir }),
  scanProjects: () => invoke<ProjectInfo[]>("scan_projects"),
  toggleFavorite: (projectPath: string) =>
    invoke<AppSettings>("toggle_favorite", { projectPath }),

  startAction: (projectPath: string, actionId: string) =>
    invoke<ProcessStateSnapshot>("start_project_action", {
      projectPath,
      actionId,
    }),
  stopAction: (processKey: string) =>
    invoke<void>("stop_project_action", { processKey }),
  stopAll: () => invoke<void>("stop_all_processes"),
  listProcesses: () => invoke<ProcessStateSnapshot[]>("list_processes"),
  getProcessLogs: (processKey: string) =>
    invoke<LogLine[]>("get_process_logs", { processKey }),
  clearProcessLogs: (processKey: string) =>
    invoke<void>("clear_process_logs", { processKey }),

  getPortStatus: () => invoke<PortStatusReport>("get_port_status"),
  killPortProcess: (pid: number) =>
    invoke<PortStatusReport>("kill_port_process", { pid }),

  createProjectConfig: (projectPath: string) =>
    invoke<ProjectInfo>("create_project_config", { projectPath }),
  readProjectConfig: (projectPath: string) =>
    invoke<string>("read_project_config", { projectPath }),
  saveProjectConfig: (projectPath: string, content: string) =>
    invoke<ProjectInfo>("save_project_config", { projectPath, content }),

  openInTerminal: (path: string) => invoke<void>("open_in_terminal", { path }),
  openInBrowser: (url: string) => openUrl(url),
  openFolder: (path: string) => openPath(path),

  getSkillContent: () => invoke<string>("get_skill_content"),
  installSkill: (target: string, projectPath?: string) =>
    invoke<SkillInstallResult>("install_skill", {
      target,
      projectPath: projectPath ?? null,
    }),

  pickDirectory: async (): Promise<string | null> => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Select Projects Directory",
    });
    if (typeof selected === "string") {
      return selected;
    }
    return null;
  },
};
