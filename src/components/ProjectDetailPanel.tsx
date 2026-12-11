import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  FolderOpen,
  Network,
  Play,
  RotateCw,
  Search,
  Sparkles,
  Square,
  Star,
  Terminal,
  Trash2,
} from "lucide-react";
import { parseAnsi, stripAnsi } from "../lib/ansi";
import {
  getStackStyle,
  isActivePortConflict,
  makeProcessKey,
  type ListeningPort,
  type LogLine,
  type PortConflict,
  type ProcessStateSnapshot,
  type ProjectAction,
  type ProjectInfo,
} from "../types";

interface ProjectDetailPanelProps {
  project: ProjectInfo;
  platform: string;
  isFavorite: boolean;
  processesByKey: Record<string, ProcessStateSnapshot>;
  logsByKey: Record<string, LogLine[]>;
  projectConflicts: PortConflict[];
  listeningPorts: ListeningPort[];
  activeLogKey: string | null;
  onSelectLogKey: (key: string) => void;
  onToggleFavorite: () => void;
  onStartAction: (action: ProjectAction) => void;
  onStopAction: (processKey: string) => void;
  onStopBlocker: (conflict: PortConflict) => Promise<void>;
  onStopBlockerAndRun: (
    conflict: PortConflict,
    action: ProjectAction,
  ) => Promise<void>;
  onJumpToProject: (projectPath: string) => void;
  onOpenPortsModal: () => void;
  onClearLogs: (processKey: string) => void;
  onOpenFolder: () => void;
  onOpenTerminal: () => void;
  onOpenUrl: (url: string) => void;
  onOpenConfigEditor: () => void;
  onInstallSkillForProject: () => void;
}

const KIND_BADGE: Record<string, string> = {
  dev: "bg-emerald-500/12 text-emerald-300 border-emerald-500/25",
  build: "bg-amber-500/12 text-amber-300 border-amber-500/25",
  test: "bg-sky-500/12 text-sky-300 border-sky-500/25",
  tool: "bg-violet-500/12 text-violet-300 border-violet-500/25",
};

export function ProjectDetailPanel({
  project,
  platform,
  isFavorite,
  processesByKey,
  logsByKey,
  projectConflicts,
  listeningPorts,
  activeLogKey,
  onSelectLogKey,
  onToggleFavorite,
  onStartAction,
  onStopAction,
  onStopBlocker,
  onStopBlockerAndRun,
  onJumpToProject,
  onOpenPortsModal,
  onClearLogs,
  onOpenFolder,
  onOpenTerminal,
  onOpenUrl,
  onOpenConfigEditor,
  onInstallSkillForProject,
}: ProjectDetailPanelProps) {
  const [logSearch, setLogSearch] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [busyConflictId, setBusyConflictId] = useState<string | null>(null);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  const handleResolveConflict = async (
    conflict: PortConflict,
    actionToRun?: ProjectAction,
  ) => {
    setBusyConflictId(conflict.id);
    try {
      if (actionToRun) {
        await onStopBlockerAndRun(conflict, actionToRun);
      } else {
        await onStopBlocker(conflict);
      }
    } finally {
      setBusyConflictId(null);
    }
  };

  // Actions for this project that have process state or logs
  const projectActionKeys = useMemo(
    () => project.actions.map((a) => makeProcessKey(project.path, a.id)),
    [project.path, project.actions],
  );

  const effectiveLogKey = useMemo(() => {
    if (activeLogKey && projectActionKeys.includes(activeLogKey)) {
      return activeLogKey;
    }
    const runningKey = projectActionKeys.find(
      (k) => processesByKey[k]?.status === "running",
    );
    if (runningKey) return runningKey;
    const withLogs = projectActionKeys.find(
      (k) => (logsByKey[k]?.length ?? 0) > 0 || processesByKey[k],
    );
    return withLogs ?? projectActionKeys[0] ?? null;
  }, [activeLogKey, projectActionKeys, processesByKey, logsByKey]);

  const activeProcessRuntimeConflict = useMemo(
    () =>
      projectConflicts.find(
        (c) =>
          c.kind === "runtime_bind_error" &&
          (!effectiveLogKey || c.processKey === effectiveLogKey),
      ) ??
      projectConflicts.find((c) => c.kind === "runtime_bind_error") ??
      null,
    [projectConflicts, effectiveLogKey],
  );

  const activeProcess = effectiveLogKey
    ? processesByKey[effectiveLogKey]
    : undefined;
  const activeLogs = effectiveLogKey ? logsByKey[effectiveLogKey] ?? [] : [];

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    if (!q) return activeLogs;
    return activeLogs.filter((l) => stripAnsi(l.text).toLowerCase().includes(q));
  }, [activeLogs, logSearch]);

  useEffect(() => {
    if (!autoScroll || !logContainerRef.current) return;
    logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
  }, [filteredLogs.length, autoScroll, effectiveLogKey]);

  const handleCopyLogs = async () => {
    const text = filteredLogs.map((l) => stripAnsi(l.text)).join("\n");
    await navigator.clipboard.writeText(text);
    setCopiedLogs(true);
    setTimeout(() => setCopiedLogs(false), 1600);
  };

  return (
    <section className="flex-1 min-w-0 flex flex-col bg-[#0c0f16] border-l border-white/[0.06] overflow-hidden">
      {/* Project Header */}
      <div className="px-5 py-4 border-b border-white/[0.06] bg-[#0f131d]">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base font-semibold text-white truncate">
                {project.name}
              </h2>
              {project.stacks.map((s) => {
                const st = getStackStyle(s);
                return (
                  <span
                    key={s}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${st.bg} ${st.text} ${st.border}`}
                  >
                    {st.label}
                  </span>
                );
              })}
            </div>
            <p className="font-mono-code text-[11px] text-slate-400 mt-1 truncate">
              {project.path}
            </p>
            {project.description && (
              <p className="text-xs text-slate-300 mt-1.5">
                {project.description}
              </p>
            )}
          </div>

          <button
            onClick={onToggleFavorite}
            className={`p-2 rounded-lg border transition cursor-pointer shrink-0 ${
              isFavorite
                ? "text-amber-400 bg-amber-500/12 border-amber-500/30"
                : "text-slate-400 bg-white/[0.03] border-white/[0.07] hover:text-white"
            }`}
            title={isFavorite ? "Remove favorite" : "Add to favorites"}
          >
            <Star
              className="w-4 h-4"
              fill={isFavorite ? "currentColor" : "none"}
            />
          </button>
        </div>

        {/* Quick Toolbar */}
        <div className="mt-3 flex items-center flex-wrap gap-2">
          <button
            onClick={onOpenFolder}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] transition cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-slate-400" />
            {platform === "macos" ? "Finder" : "Explorer"}
          </button>
          <button
            onClick={onOpenTerminal}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] transition cursor-pointer"
          >
            <Terminal className="w-3.5 h-3.5 text-slate-400" />
            Terminal
          </button>
          <button
            onClick={onOpenConfigEditor}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border transition cursor-pointer ${
              project.hasConfig
                ? "text-indigo-200 bg-indigo-500/12 hover:bg-indigo-500/20 border-indigo-400/30"
                : "text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.07]"
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            {project.hasConfig ? "Edit devhelper.toml" : "Create devhelper.toml"}
          </button>
          <button
            onClick={onInstallSkillForProject}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-300 bg-white/[0.04] hover:bg-indigo-500/15 hover:text-indigo-200 border border-white/[0.07] hover:border-indigo-400/25 transition cursor-pointer"
            title="Install devhelper-config SKILL.md into this repository"
          >
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
            Add Skill
          </button>
        </div>

        {project.configError && (
          <div className="mt-3 p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-medium">devhelper.toml parse error</div>
              <div className="font-mono-code text-[11px] opacity-85 mt-0.5">
                {project.configError}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Actions List */}
      <div className="px-5 py-3.5 border-b border-white/[0.06] max-h-[38%] overflow-y-auto space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Launch Commands ({project.actions.length})
          </span>
          <span className="text-[11px] text-slate-500">
            OS: {platform === "macos" ? "macOS" : platform === "windows" ? "Windows" : "Linux"}
          </span>
        </div>

        {project.actions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 p-4 text-center text-xs text-slate-400">
            No runnable commands auto-detected. Click{" "}
            <button
              onClick={onOpenConfigEditor}
              className="text-indigo-300 underline cursor-pointer"
            >
              Create devhelper.toml
            </button>{" "}
            or use the AI Agent Skill to configure this project.
          </div>
        ) : (
          <div className="space-y-2">
            {project.actions.map((action) => {
              const key = makeProcessKey(project.path, action.id);
              const proc = processesByKey[key];
              const isRunning = proc?.status === "running";
              const actionListeners = listeningPorts.filter(
                (lp) => lp.managedProcessKey === key,
              );
              const actionConflicts = projectConflicts.filter(
                (c) => c.processKey === key,
              );
              const activeActionConflicts =
                actionConflicts.filter(isActivePortConflict);
              const sharedActionConflicts = actionConflicts.filter(
                (c) => c.kind === "shared_config",
              );

              const liveUrls = actionListeners.map(
                (lp) => `http://localhost:${lp.port}`,
              );
              const urls = Array.from(
                new Set([
                  ...(proc?.detectedUrls ?? []),
                  ...liveUrls,
                  ...(action.url ? [action.url] : []),
                ]),
              );
              const allPorts = Array.from(
                new Set([
                  ...actionListeners.map((lp) => lp.port),
                  ...(action.ports ?? []),
                ]),
              ).sort((a, b) => a - b);
              const conflictedPortSet = new Set(
                activeActionConflicts
                  .map((c) => c.port)
                  .filter((p): p is number => typeof p === "number"),
              );
              const livePortSet = new Set(actionListeners.map((lp) => lp.port));

              const isSelectedLog = effectiveLogKey === key;

              return (
                <div
                  key={action.id}
                  onClick={() => onSelectLogKey(key)}
                  className={`rounded-xl border p-3 transition cursor-pointer ${
                    activeActionConflicts.some((c) => c.severity === "error")
                      ? "bg-[#1a1118] border-rose-500/40"
                      : activeActionConflicts.length > 0
                        ? "bg-[#181513] border-amber-500/35"
                        : isSelectedLog
                          ? "bg-[#151b28] border-indigo-400/35"
                          : "bg-[#111520] border-white/[0.06] hover:border-white/[0.12]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        {isRunning && (
                          <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                        )}
                        <span className="text-xs font-semibold text-white">
                          {action.name}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                            KIND_BADGE[action.kind] ?? KIND_BADGE.dev
                          }`}
                        >
                          {action.kind}
                        </span>
                        {action.primary && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-white/[0.06] text-slate-300">
                            primary
                          </span>
                        )}
                        {allPorts.map((port) => {
                          const isConflicted = conflictedPortSet.has(port);
                          const isLive = livePortSet.has(port);
                          return (
                            <span
                              key={port}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono-code border ${
                                isConflicted
                                  ? "bg-amber-500/15 text-amber-200 border-amber-500/35"
                                  : isLive
                                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                    : "bg-white/[0.04] text-slate-400 border-white/[0.07]"
                              }`}
                            >
                              {isConflicted && (
                                <AlertTriangle className="w-2.5 h-2.5 text-amber-300" />
                              )}
                              :{port}
                            </span>
                          );
                        })}
                        <span className="text-[10px] text-slate-500">
                          {action.source === "config" ? "toml" : "auto"}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center gap-2 text-[11px] font-mono-code text-slate-300/90">
                        <span className="text-slate-500">$</span>
                        <span className="truncate">{action.resolvedCommand}</span>
                        {action.cwd && action.cwd !== "." && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-400 shrink-0">
                            cwd: {action.cwd}
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {urls.slice(0, 1).map((u) => (
                        <button
                          key={u}
                          onClick={() => onOpenUrl(u)}
                          title={`Open ${u}`}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium bg-sky-500/12 text-sky-300 hover:bg-sky-500/22 border border-sky-400/25 transition cursor-pointer"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span className="max-w-[120px] truncate">
                            {u.replace(/^https?:\/\//, "")}
                          </span>
                        </button>
                      ))}

                      {isRunning ? (
                        <>
                          <button
                            onClick={() => onStartAction(action)}
                            title="Restart"
                            className="p-1.5 rounded-lg text-amber-300 bg-amber-500/12 hover:bg-amber-500/22 border border-amber-500/25 transition cursor-pointer"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => onStopAction(key)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 border border-rose-500/30 transition cursor-pointer"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            Stop
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => {
                            onSelectLogKey(key);
                            onStartAction(action);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-500/30 transition cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          Run
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Inline Port Conflict Callouts for this action */}
                  {activeActionConflicts.length > 0 && (
                    <div
                      className="mt-2.5 space-y-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {activeActionConflicts.map((conflict) => {
                        const isErr = conflict.severity === "error";
                        const canStop =
                          !!conflict.blockerProcessKey ||
                          (!!conflict.blockerPid && conflict.blockerPid > 1);
                        const isBusy = busyConflictId === conflict.id;

                        return (
                          <div
                            key={conflict.id}
                            className={`px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 flex-wrap ${
                              isErr
                                ? "bg-rose-500/10 border-rose-500/30 text-rose-200"
                                : "bg-amber-500/10 border-amber-500/30 text-amber-200"
                            }`}
                          >
                            <div className="min-w-0 flex-1 flex items-start gap-2">
                              <AlertTriangle
                                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                  isErr ? "text-rose-400" : "text-amber-400"
                                }`}
                              />
                              <div className="min-w-0">
                                <div className="text-[11px] font-medium">
                                  {conflict.summary}
                                </div>
                                {conflict.blockerCommand && (
                                  <div
                                    title={conflict.blockerCommand}
                                    className="font-mono-code text-[10px] opacity-75 truncate mt-0.5"
                                  >
                                    {conflict.blockerCommand}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {conflict.blockerProjectPath && (
                                <button
                                  onClick={() =>
                                    onJumpToProject(
                                      conflict.blockerProjectPath!,
                                    )
                                  }
                                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded text-[10px] font-medium bg-white/[0.08] hover:bg-white/[0.14] text-white transition cursor-pointer"
                                >
                                  View
                                  <ArrowUpRight className="w-2.5 h-2.5" />
                                </button>
                              )}
                              {canStop && (
                                <button
                                  onClick={() =>
                                    handleResolveConflict(conflict)
                                  }
                                  disabled={isBusy}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 border border-rose-400/30 transition cursor-pointer disabled:opacity-50"
                                >
                                  <Square className="w-2.5 h-2.5 fill-current" />
                                  {isBusy
                                    ? "Stopping…"
                                    : conflict.blockerProcessKey
                                      ? `Stop ${conflict.blockerProjectName ?? "App"}`
                                      : `Kill PID ${conflict.blockerPid}`}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Subtle shared configured port hint when not actively occupied */}
                  {activeActionConflicts.length === 0 &&
                    sharedActionConflicts.length > 0 && (
                      <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-400">
                        <Network className="w-3 h-3 text-slate-500 shrink-0" />
                        <span className="truncate">
                          {sharedActionConflicts[0].summary}
                        </span>
                      </div>
                    )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Log Console */}
      <div className="flex-1 min-h-0 flex flex-col bg-[#080a0f]">
        {activeProcessRuntimeConflict && (
          <div className="px-4 py-2.5 border-b border-rose-500/30 bg-rose-500/[0.09] flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0 flex-1 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-rose-200">
                  {activeProcessRuntimeConflict.summary}
                </div>
                {activeProcessRuntimeConflict.errorLine && (
                  <div className="font-mono-code text-[11px] text-rose-200/80 truncate mt-0.5">
                    {activeProcessRuntimeConflict.errorLine}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {(activeProcessRuntimeConflict.blockerProcessKey ||
                (activeProcessRuntimeConflict.blockerPid &&
                  activeProcessRuntimeConflict.blockerPid > 1)) &&
                (() => {
                  const targetAction = project.actions.find(
                    (a) => a.id === activeProcessRuntimeConflict.actionId,
                  );
                  if (!targetAction) return null;
                  const isBusy =
                    busyConflictId === activeProcessRuntimeConflict.id;
                  return (
                    <button
                      onClick={() =>
                        handleResolveConflict(
                          activeProcessRuntimeConflict,
                          targetAction,
                        )
                      }
                      disabled={isBusy}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-amber-500 hover:bg-amber-400 text-slate-950 transition cursor-pointer disabled:opacity-50"
                    >
                      <RotateCw className="w-3 h-3" />
                      {isBusy ? "Resolving…" : "Stop Blocker & Restart"}
                    </button>
                  );
                })()}
              <button
                onClick={onOpenPortsModal}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] text-slate-200 bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 transition cursor-pointer"
              >
                <Network className="w-3 h-3" />
                Ports
              </button>
            </div>
          </div>
        )}

        <div className="px-4 py-2 border-b border-white/[0.06] flex items-center justify-between gap-2 bg-[#0d1018]">
          <div className="flex items-center gap-2 min-w-0">
            <Terminal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="text-xs font-medium text-slate-200 truncate">
              {activeProcess ? activeProcess.actionName : "Console Output"}
            </span>
            {activeProcess && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                  activeProcess.status === "running"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : activeProcess.status === "failed"
                      ? "bg-rose-500/15 text-rose-300"
                      : activeProcess.status === "stopped"
                        ? "bg-amber-500/15 text-amber-300"
                        : "bg-slate-500/15 text-slate-300"
                }`}
              >
                {activeProcess.status}
                {activeProcess.status === "running" && activeProcess.pid
                  ? ` · PID ${activeProcess.pid}`
                  : activeProcess.exitCode !== null &&
                      activeProcess.exitCode !== undefined
                    ? ` · code ${activeProcess.exitCode}`
                    : ""}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <div className="relative">
              <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Filter logs..."
                className="w-36 pl-6 pr-2 py-1 rounded-md bg-white/[0.04] border border-white/[0.07] text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-indigo-400/50"
              />
            </div>

            <button
              onClick={() => setAutoScroll((v) => !v)}
              className={`px-2 py-1 rounded-md text-[11px] border transition cursor-pointer ${
                autoScroll
                  ? "bg-indigo-500/15 text-indigo-300 border-indigo-400/30"
                  : "bg-white/[0.03] text-slate-400 border-white/[0.07]"
              }`}
              title="Toggle auto-scroll"
            >
              Follow
            </button>

            <button
              onClick={handleCopyLogs}
              disabled={filteredLogs.length === 0}
              title="Copy logs"
              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.07] transition cursor-pointer disabled:opacity-30"
            >
              {copiedLogs ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              onClick={() => effectiveLogKey && onClearLogs(effectiveLogKey)}
              disabled={!effectiveLogKey || activeLogs.length === 0}
              title="Clear console"
              className="p-1.5 rounded-md text-slate-400 hover:text-rose-300 hover:bg-white/[0.07] transition cursor-pointer disabled:opacity-30"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div
          ref={logContainerRef}
          className="flex-1 overflow-y-auto p-3.5 font-mono-code text-[12px] leading-relaxed select-text"
        >
          {filteredLogs.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-500 text-xs">
              <p>
                {activeLogs.length === 0
                  ? "Start an action above to view live output here."
                  : "No log lines match your filter."}
              </p>
            </div>
          ) : (
            filteredLogs.map((line) => {
              const segments = parseAnsi(line.text);
              const baseColor =
                line.stream === "system"
                  ? "text-indigo-300/90"
                  : line.stream === "stderr"
                    ? "text-rose-200/90"
                    : "text-slate-200";

              return (
                <div
                  key={line.seq}
                  className={`whitespace-pre-wrap break-all ${baseColor}`}
                >
                  {segments.map((seg, idx) => (
                    <span key={idx} className={seg.className}>
                      {seg.text}
                    </span>
                  ))}
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
