import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  ExternalLink,
  Info,
  Network,
  RefreshCw,
  Search,
  Square,
  X,
} from "lucide-react";
import {
  isActivePortConflict,
  type ListeningPort,
  type PortConflict,
  type PortStatusReport,
  type ProjectInfo,
} from "../types";

interface PortsModalProps {
  report: PortStatusReport;
  projects: ProjectInfo[];
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
  onStopManagedProcess: (processKey: string) => Promise<void>;
  onKillExternalPid: (pid: number, label: string) => Promise<void>;
  onJumpToProject: (projectPath: string) => void;
  onOpenUrl: (url: string) => void;
}

type ModalTab = "conflicts" | "ports";

export function PortsModal({
  report,
  projects,
  refreshing,
  onRefresh,
  onClose,
  onStopManagedProcess,
  onKillExternalPid,
  onJumpToProject,
  onOpenUrl,
}: PortsModalProps) {
  const activeConflicts = useMemo(
    () => report.conflicts.filter(isActivePortConflict),
    [report.conflicts],
  );
  const sharedConflicts = useMemo(
    () => report.conflicts.filter((c) => c.kind === "shared_config"),
    [report.conflicts],
  );

  const [tab, setTab] = useState<ModalTab>(
    activeConflicts.length > 0 || sharedConflicts.length > 0
      ? "conflicts"
      : "ports",
  );
  const [search, setSearch] = useState("");
  const [showAllSystemPorts, setShowAllSystemPorts] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Set of all ports configured or actively conflicted by workspace projects
  const workspacePorts = useMemo(() => {
    const set = new Set<number>();
    for (const p of projects) {
      for (const a of p.actions) {
        for (const port of a.ports) {
          set.add(port);
        }
      }
    }
    for (const c of report.conflicts) {
      if (c.port) set.add(c.port);
    }
    return set;
  }, [projects, report.conflicts]);

  const conflictPorts = useMemo(() => {
    const set = new Set<number>();
    for (const c of activeConflicts) {
      if (c.port) set.add(c.port);
    }
    return set;
  }, [activeConflicts]);

  // Group shared config overlaps by port so each port is shown once cleanly
  const groupedShared = useMemo(() => {
    const byPort = new Map<
      number,
      {
        port: number;
        apps: { projectPath: string; projectName: string; actionName: string }[];
      }
    >();

    for (const c of sharedConflicts) {
      if (!c.port) continue;
      let group = byPort.get(c.port);
      if (!group) {
        group = { port: c.port, apps: [] };
        byPort.set(c.port, group);
      }
      if (
        !group.apps.some(
          (a) =>
            a.projectPath === c.projectPath && a.actionName === c.actionName,
        )
      ) {
        group.apps.push({
          projectPath: c.projectPath,
          projectName: c.projectName,
          actionName: c.actionName,
        });
      }
    }

    return Array.from(byPort.values()).sort((a, b) => a.port - b.port);
  }, [sharedConflicts]);

  const filteredPorts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const isLikelyDevPort = (lp: ListeningPort) => {
      if (lp.managedProcessKey) return true;
      if (workspacePorts.has(lp.port)) return true;
      // Common localhost dev port ranges & known dev tools
      const proc = lp.processName.toLowerCase();
      if (
        [
          "node",
          "bun",
          "deno",
          "python",
          "python3",
          "uvicorn",
          "gunicorn",
          "ruby",
          "go",
          "cargo",
          "vite",
          "next",
          "java",
          "dotnet",
          "postgres",
          "redis",
          "mysqld",
          "mongod",
          "docker",
          "com.docker",
          "nginx",
          "caddy",
          "php",
          "beam.smp",
        ].some((k) => proc.includes(k))
      ) {
        return true;
      }
      return lp.port >= 1024 && lp.port <= 9999;
    };

    return report.listeningPorts
      .filter((lp) => (showAllSystemPorts ? true : isLikelyDevPort(lp)))
      .filter((lp) => {
        if (!q) return true;
        const hay = [
          String(lp.port),
          lp.address,
          String(lp.pid),
          lp.processName,
          lp.commandLine ?? "",
          lp.managedProjectName ?? "",
          lp.managedActionName ?? "",
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        const aConflict = conflictPorts.has(a.port) ? 1 : 0;
        const bConflict = conflictPorts.has(b.port) ? 1 : 0;
        if (aConflict !== bConflict) return bConflict - aConflict;

        const aManaged = a.managedProcessKey ? 1 : 0;
        const bManaged = b.managedProcessKey ? 1 : 0;
        if (aManaged !== bManaged) return bManaged - aManaged;

        return a.port - b.port;
      });
  }, [
    report.listeningPorts,
    showAllSystemPorts,
    search,
    workspacePorts,
    conflictPorts,
  ]);

  const handleStopManaged = async (key: string) => {
    setBusyId(key);
    try {
      await onStopManagedProcess(key);
    } finally {
      setBusyId(null);
    }
  };

  const handleKillPid = async (pid: number, label: string) => {
    setBusyId(`pid:${pid}`);
    try {
      await onKillExternalPid(pid, label);
    } finally {
      setBusyId(null);
    }
  };

  const renderConflictCard = (conflict: PortConflict) => {
    const isError = conflict.severity === "error";
    const stopKey = conflict.blockerProcessKey;
    const blockerPid = conflict.blockerPid;
    const isBusy =
      (stopKey && busyId === stopKey) ||
      (blockerPid && busyId === `pid:${blockerPid}`);

    return (
      <div
        key={conflict.id}
        className={`rounded-xl border p-3.5 space-y-2.5 ${
          isError
            ? "bg-rose-500/[0.07] border-rose-500/30"
            : "bg-amber-500/[0.07] border-amber-500/30"
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <AlertTriangle
                className={`w-4 h-4 shrink-0 ${
                  isError ? "text-rose-400" : "text-amber-400"
                }`}
              />
              {conflict.port && (
                <span
                  className={`px-1.5 py-0.5 rounded font-mono-code text-[11px] font-semibold border ${
                    isError
                      ? "bg-rose-500/15 text-rose-200 border-rose-500/35"
                      : "bg-amber-500/15 text-amber-200 border-amber-500/35"
                  }`}
                >
                  :{conflict.port}
                </span>
              )}
              <span className="text-xs font-semibold text-white">
                {conflict.projectName}
              </span>
              <span className="text-[11px] text-slate-400">
                · {conflict.actionName}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                  conflict.kind === "runtime_bind_error"
                    ? "bg-rose-500/20 text-rose-300"
                    : conflict.kind === "occupied_by_app"
                      ? "bg-amber-500/20 text-amber-200"
                      : "bg-orange-500/20 text-orange-200"
                }`}
              >
                {conflict.kind === "runtime_bind_error"
                  ? "Runtime error"
                  : conflict.kind === "occupied_by_app"
                    ? "DevHelper app conflict"
                    : "External process"}
              </span>
            </div>

            <p className="text-xs text-slate-200 mt-1.5">{conflict.summary}</p>

            {conflict.blockerCommand && (
              <p
                title={conflict.blockerCommand}
                className="font-mono-code text-[11px] text-slate-400 mt-1 truncate"
              >
                {conflict.blockerCommand}
              </p>
            )}

            {conflict.errorLine && (
              <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-black/35 border border-white/[0.07] font-mono-code text-[11px] text-rose-200/90 break-all">
                {conflict.errorLine}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            {stopKey ? (
              <button
                onClick={() => handleStopManaged(stopKey)}
                disabled={!!isBusy}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/30 transition cursor-pointer disabled:opacity-50"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                {isBusy
                  ? "Stopping…"
                  : `Stop ${conflict.blockerProjectName ?? "App"}`}
              </button>
            ) : blockerPid ? (
              <button
                onClick={() =>
                  handleKillPid(
                    blockerPid,
                    conflict.blockerName ?? `PID ${blockerPid}`,
                  )
                }
                disabled={!!isBusy}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/30 transition cursor-pointer disabled:opacity-50"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                {isBusy ? "Stopping…" : `Stop PID ${blockerPid}`}
              </button>
            ) : null}

            {conflict.blockerProjectPath && (
              <button
                onClick={() => {
                  onJumpToProject(conflict.blockerProjectPath!);
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] text-slate-300 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] transition cursor-pointer"
              >
                {conflict.blockerProjectName ?? "Blocker"}
                <ArrowUpRight className="w-3 h-3" />
              </button>
            )}

            <button
              onClick={() => {
                onJumpToProject(conflict.projectPath);
                onClose();
              }}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] text-indigo-200 bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/25 transition cursor-pointer"
            >
              View App
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-6">
      <div className="w-full max-w-3xl rounded-2xl bg-[#111520] border border-white/10 shadow-2xl flex flex-col max-h-[84vh] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg border flex items-center justify-center ${
                activeConflicts.length > 0
                  ? "bg-amber-500/15 border-amber-500/30 text-amber-300"
                  : "bg-indigo-500/15 border-indigo-400/30 text-indigo-300"
              }`}
            >
              <Network className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                Localhost Ports & Conflicts
              </h3>
              <p className="text-[11px] text-slate-400">
                Detects live port collisions across DevHelper apps and external
                local processes.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={onRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshing ? "animate-spin text-indigo-400" : ""}`}
              />
              Refresh
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.07] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 border-b border-white/[0.06] flex items-center justify-between gap-3 bg-[#0e121b]">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setTab("conflicts")}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
                tab === "conflicts"
                  ? "border-amber-400 text-white"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <span>Conflicts & Overlaps</span>
              {activeConflicts.length > 0 ? (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-300">
                  {activeConflicts.length}
                </span>
              ) : groupedShared.length > 0 ? (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-white/[0.08] text-slate-300">
                  {groupedShared.length} shared
                </span>
              ) : null}
            </button>
            <button
              onClick={() => setTab("ports")}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
                tab === "ports"
                  ? "border-indigo-400 text-white"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <span>Listening Ports</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-white/[0.07] text-slate-300 tabular-nums">
                {report.listeningPorts.length}
              </span>
            </button>
          </div>

          {tab === "ports" && (
            <div className="flex items-center gap-2 pb-2">
              <div className="relative">
                <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter port or process…"
                  className="w-44 pl-7 pr-2 py-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-indigo-400/50"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showAllSystemPorts}
                  onChange={(e) => setShowAllSystemPorts(e.target.checked)}
                  className="h-3.5 w-3.5 accent-indigo-500 cursor-pointer"
                />
                All system ports
              </label>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {tab === "conflicts" ? (
            <>
              {/* Active Conflicts */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Active Port Conflicts ({activeConflicts.length})
                  </h4>
                </div>

                {activeConflicts.length === 0 ? (
                  <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] p-4 text-xs text-emerald-200/90 flex items-center gap-2.5">
                    <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
                    <span>
                      No active localhost port conflicts detected right now.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {activeConflicts.map(renderConflictCard)}
                  </div>
                )}
              </div>

              {/* Shared Configured Ports */}
              {groupedShared.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-slate-400" />
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Shared Configured Ports ({groupedShared.length})
                    </h4>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Multiple workspace projects default to the same localhost
                    port. Running them simultaneously will cause a port
                    conflict.
                  </p>
                  <div className="space-y-2">
                    {groupedShared.map((group) => (
                      <div
                        key={group.port}
                        className="rounded-xl border border-white/[0.07] bg-[#0d111a] p-3 flex items-center justify-between gap-3 flex-wrap"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded font-mono-code text-xs font-semibold bg-white/[0.06] text-slate-200 border border-white/10">
                            :{group.port}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            shared by
                          </span>
                          {group.apps.map((app) => (
                            <button
                              key={`${app.projectPath}::${app.actionName}`}
                              onClick={() => {
                                onJumpToProject(app.projectPath);
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] bg-indigo-500/12 text-indigo-200 hover:bg-indigo-500/22 border border-indigo-400/25 transition cursor-pointer"
                            >
                              <span>{app.projectName}</span>
                              <ArrowUpRight className="w-2.5 h-2.5 opacity-70" />
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-2">
              {filteredPorts.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  No matching listening TCP ports found.
                  {!showAllSystemPorts && (
                    <button
                      onClick={() => setShowAllSystemPorts(true)}
                      className="ml-1.5 text-indigo-300 underline cursor-pointer"
                    >
                      Show all system ports
                    </button>
                  )}
                </div>
              ) : (
                filteredPorts.map((lp) => {
                  const hasConflict = conflictPorts.has(lp.port);
                  const isManaged = !!lp.managedProcessKey;
                  const isBusy =
                    (lp.managedProcessKey &&
                      busyId === lp.managedProcessKey) ||
                    busyId === `pid:${lp.pid}`;

                  return (
                    <div
                      key={`${lp.pid}:${lp.port}:${lp.address}`}
                      className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${
                        hasConflict
                          ? "bg-amber-500/[0.06] border-amber-500/30"
                          : isManaged
                            ? "bg-emerald-500/[0.05] border-emerald-500/25"
                            : "bg-[#0d111a] border-white/[0.07]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded font-mono-code text-xs font-semibold bg-white/[0.06] text-white border border-white/10">
                            :{lp.port}
                          </span>
                          <span className="font-mono-code text-[11px] text-slate-500">
                            {lp.address}
                          </span>

                          {isManaged ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                              {lp.managedProjectName} · {lp.managedActionName}
                            </span>
                          ) : (
                            <span className="text-xs font-medium text-slate-200">
                              {lp.processName}
                            </span>
                          )}

                          <span className="font-mono-code text-[10px] text-slate-500">
                            PID {lp.pid}
                          </span>

                          {hasConflict && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/20 text-amber-200 border border-amber-500/30">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              conflict
                            </span>
                          )}
                        </div>

                        {lp.commandLine && (
                          <p
                            title={lp.commandLine}
                            className="font-mono-code text-[11px] text-slate-400 mt-1 truncate"
                          >
                            {lp.commandLine}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() =>
                            onOpenUrl(`http://localhost:${lp.port}`)
                          }
                          title={`Open http://localhost:${lp.port}`}
                          className="p-1.5 rounded-lg text-sky-300 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-400/20 transition cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>

                        {lp.managedProjectPath && (
                          <button
                            onClick={() => {
                              onJumpToProject(lp.managedProjectPath!);
                              onClose();
                            }}
                            className="px-2 py-1.5 rounded-lg text-[11px] text-indigo-200 bg-indigo-500/12 hover:bg-indigo-500/22 border border-indigo-400/25 transition cursor-pointer"
                          >
                            View
                          </button>
                        )}

                        {lp.managedProcessKey ? (
                          <button
                            onClick={() =>
                              handleStopManaged(lp.managedProcessKey!)
                            }
                            disabled={!!isBusy}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/30 transition cursor-pointer disabled:opacity-50"
                          >
                            <Square className="w-2.5 h-2.5 fill-current" />
                            {isBusy ? "Stopping…" : "Stop"}
                          </button>
                        ) : lp.pid > 1 ? (
                          <button
                            onClick={() =>
                              handleKillPid(lp.pid, lp.processName)
                            }
                            disabled={!!isBusy}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-rose-500/12 hover:bg-rose-500/22 text-rose-300 border border-rose-500/25 transition cursor-pointer disabled:opacity-50"
                          >
                            <Square className="w-2.5 h-2.5 fill-current" />
                            {isBusy ? "Stopping…" : "Kill"}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
