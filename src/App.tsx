import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  AlertTriangle,
  FolderPlus,
  Network,
  Search,
  Sparkles,
  Square,
  Terminal,
} from "lucide-react";
import { api } from "./lib/api";
import { Sidebar, type NavFilter } from "./components/Sidebar";
import { ProjectCard } from "./components/ProjectCard";
import { ProjectDetailPanel } from "./components/ProjectDetailPanel";
import { ConfigEditorModal } from "./components/ConfigEditorModal";
import { SkillModal } from "./components/SkillModal";
import { SettingsModal } from "./components/SettingsModal";
import { PortsModal } from "./components/PortsModal";
import { PortConflictPromptModal } from "./components/PortConflictPromptModal";
import {
  isActivePortConflict,
  makeProcessKey,
  type AppSettings,
  type LogLine,
  type PortConflict,
  type PortStatusReport,
  type ProcessLogEvent,
  type ProcessStateSnapshot,
  type ProjectAction,
  type ProjectInfo,
  type SuggestedWorkspace,
} from "./types";

const MAX_CLIENT_LOGS = 2000;

export function App() {
  const [platform, setPlatform] = useState("macos");
  const [settings, setSettings] = useState<AppSettings>({
    workspaceDirs: [],
    favorites: [],
    recentRuns: {},
    trayEnabled: true,
    closeToTray: false,
    scanDepth: 1,
  });
  const [suggestedWorkspaces, setSuggestedWorkspaces] = useState<
    SuggestedWorkspace[]
  >([]);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [processesByKey, setProcessesByKey] = useState<
    Record<string, ProcessStateSnapshot>
  >({});
  const [logsByKey, setLogsByKey] = useState<Record<string, LogLine[]>>({});

  const [navFilter, setNavFilter] = useState<NavFilter>("all");
  const [selectedStack, setSelectedStack] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedProjectPath, setSelectedProjectPath] = useState<string | null>(
    null,
  );
  const [activeLogKey, setActiveLogKey] = useState<string | null>(null);

  const [scanning, setScanning] = useState(false);
  const [refreshingPorts, setRefreshingPorts] = useState(false);
  const [portReport, setPortReport] = useState<PortStatusReport>({
    listeningPorts: [],
    conflicts: [],
    scannedAt: 0,
  });
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [showSkillModal, setShowSkillModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showPortsModal, setShowPortsModal] = useState(false);
  const [pendingConflictLaunch, setPendingConflictLaunch] = useState<{
    project: ProjectInfo;
    action: ProjectAction;
    conflicts: PortConflict[];
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const portRefreshInFlightRef = useRef(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  const refreshPortStatus = useCallback(async (showSpinner = false) => {
    if (portRefreshInFlightRef.current) return null;
    portRefreshInFlightRef.current = true;
    if (showSpinner) setRefreshingPorts(true);
    try {
      const report = await api.getPortStatus();
      setPortReport(report);
      return report;
    } catch (err) {
      console.error("Failed to refresh port status:", err);
      return null;
    } finally {
      portRefreshInFlightRef.current = false;
      if (showSpinner) setRefreshingPorts(false);
    }
  }, []);

  // Initial load
  useEffect(() => {
    (async () => {
      try {
        const [plat, loadedSettings, suggested, initialProcs] =
          await Promise.all([
            api.getPlatform(),
            api.getSettings(),
            api.getSuggestedWorkspaces(),
            api.listProcesses(),
          ]);
        setPlatform(plat);
        setSettings(loadedSettings);
        setSuggestedWorkspaces(suggested);

        const procMap: Record<string, ProcessStateSnapshot> = {};
        for (const p of initialProcs) {
          procMap[p.key] = p;
        }
        setProcessesByKey(procMap);

        if (loadedSettings.workspaceDirs.length > 0) {
          setScanning(true);
          const scanned = await api.scanProjects();
          setProjects(scanned);
          if (scanned.length > 0) {
            setSelectedProjectPath(scanned[0].path);
          }
          setScanning(false);
        }
        await refreshPortStatus();
      } catch (err) {
        console.error("Failed to initialize DevHelper:", err);
      }
    })();
  }, [refreshPortStatus]);

  // Periodically inspect localhost listening ports while the window is visible
  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshPortStatus();
      }
    }, 4000);

    const onFocus = () => {
      void refreshPortStatus();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshPortStatus]);

  // Subscribe to real-time backend process events
  useEffect(() => {
    let unlistenLog: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;
    let unlistenTray: (() => void) | undefined;

    (async () => {
      unlistenLog = await listen<ProcessLogEvent>("process-log", (event) => {
        const { key, line, detectedUrl, portConflict } = event.payload;
        setLogsByKey((prev) => {
          const existing = prev[key] ?? [];
          const next =
            existing.length >= MAX_CLIENT_LOGS
              ? [...existing.slice(existing.length - MAX_CLIENT_LOGS + 1), line]
              : [...existing, line];
          return { ...prev, [key]: next };
        });

        if (detectedUrl || portConflict) {
          setProcessesByKey((prev) => {
            const proc = prev[key];
            if (!proc) return prev;
            const nextUrls =
              detectedUrl && !proc.detectedUrls.includes(detectedUrl)
                ? [...proc.detectedUrls, detectedUrl]
                : proc.detectedUrls;
            const nextConflict = portConflict ?? proc.portConflict;
            return {
              ...prev,
              [key]: {
                ...proc,
                detectedUrls: nextUrls,
                portConflict: nextConflict,
              },
            };
          });
        }

        if (portConflict) {
          const portLabel = portConflict.port ? `:${portConflict.port}` : "";
          showToast(
            `Port conflict detected${portLabel ? ` on ${portLabel}` : ""} — click Ports to inspect`,
          );
          void refreshPortStatus();
        }
      });

      unlistenStatus = await listen<ProcessStateSnapshot>(
        "process-status",
        (event) => {
          const snap = event.payload;
          setProcessesByKey((prev) => ({
            ...prev,
            [snap.key]: snap,
          }));
          // Refresh localhost port bindings shortly after process state changes
          setTimeout(() => {
            void refreshPortStatus();
          }, 450);
        },
      );

      unlistenTray = await listen<string>("tray-launched", (event) => {
        setSelectedProjectPath(event.payload);
      });
    })();

    return () => {
      unlistenLog?.();
      unlistenStatus?.();
      unlistenTray?.();
    };
  }, [refreshPortStatus, showToast]);

  // Load existing logs when selecting a log key that hasn't been hydrated yet
  useEffect(() => {
    if (!activeLogKey) return;
    if (logsByKey[activeLogKey]) return;
    api
      .getProcessLogs(activeLogKey)
      .then((lines) => {
        if (lines.length > 0) {
          setLogsByKey((prev) => ({ ...prev, [activeLogKey]: lines }));
        }
      })
      .catch(console.error);
  }, [activeLogKey, logsByKey]);

  // Global Cmd+K / Ctrl+K shortcut to focus search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const isProjectRunning = useCallback(
    (project: ProjectInfo) =>
      project.actions.some(
        (a) =>
          processesByKey[makeProcessKey(project.path, a.id)]?.status ===
          "running",
      ),
    [processesByKey],
  );

  const runningProcessCount = useMemo(
    () =>
      Object.values(processesByKey).filter((p) => p.status === "running")
        .length,
    [processesByKey],
  );

  const activePortConflicts = useMemo(
    () => portReport.conflicts.filter(isActivePortConflict),
    [portReport.conflicts],
  );

  const conflictsByProject = useMemo(() => {
    const map = new Map<string, PortConflict[]>();
    for (const c of portReport.conflicts) {
      const list = map.get(c.projectPath);
      if (list) {
        list.push(c);
      } else {
        map.set(c.projectPath, [c]);
      }
    }
    return map;
  }, [portReport.conflicts]);

  const projectsWithActiveConflict = useMemo(() => {
    const set = new Set<string>();
    for (const c of activePortConflicts) {
      set.add(c.projectPath);
    }
    return set;
  }, [activePortConflicts]);

  const counts = useMemo(
    () => ({
      all: projects.length,
      running: projects.filter(isProjectRunning).length,
      conflicts: projects.filter((p) => projectsWithActiveConflict.has(p.path))
        .length,
      favorites: projects.filter((p) => settings.favorites.includes(p.path))
        .length,
      configured: projects.filter((p) => p.hasConfig).length,
    }),
    [projects, isProjectRunning, projectsWithActiveConflict, settings.favorites],
  );

  const availableStacks = useMemo(() => {
    const map = new Map<string, number>();
    for (const proj of projects) {
      const combined = new Set([...proj.stacks, ...proj.tags]);
      for (const s of combined) {
        const key = s.toLowerCase();
        map.set(key, (map.get(key) ?? 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([stack, count]) => ({ stack, count }))
      .sort((a, b) => b.count - a.count || a.stack.localeCompare(b.stack));
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return projects
      .filter((p) => {
        if (navFilter === "running" && !isProjectRunning(p)) return false;
        if (
          navFilter === "conflicts" &&
          !projectsWithActiveConflict.has(p.path)
        )
          return false;
        if (navFilter === "favorites" && !settings.favorites.includes(p.path))
          return false;
        if (navFilter === "configured" && !p.hasConfig) return false;

        if (selectedStack) {
          const allTags = [...p.stacks, ...p.tags].map((s) => s.toLowerCase());
          if (!allTags.includes(selectedStack)) return false;
        }

        if (q) {
          const hay = [
            p.name,
            p.description ?? "",
            p.path,
            ...p.stacks,
            ...p.tags,
            ...p.actions.map(
              (a) =>
                `${a.name} ${a.resolvedCommand} ${a.ports.map((pt) => `:${pt} ${pt}`).join(" ")}`,
            ),
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aRun = isProjectRunning(a) ? 1 : 0;
        const bRun = isProjectRunning(b) ? 1 : 0;
        if (aRun !== bRun) return bRun - aRun;

        const aFav = settings.favorites.includes(a.path) ? 1 : 0;
        const bFav = settings.favorites.includes(b.path) ? 1 : 0;
        if (aFav !== bFav) return bFav - aFav;

        const aRec = settings.recentRuns[a.path] ?? 0;
        const bRec = settings.recentRuns[b.path] ?? 0;
        if (aRec !== bRec) return bRec - aRec;

        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
  }, [
    projects,
    navFilter,
    selectedStack,
    searchQuery,
    isProjectRunning,
    projectsWithActiveConflict,
    settings.favorites,
    settings.recentRuns,
  ]);

  const selectedProject = useMemo(
    () =>
      projects.find((p) => p.path === selectedProjectPath) ??
      filteredProjects[0] ??
      null,
    [projects, selectedProjectPath, filteredProjects],
  );

  // Actions
  const handleAddWorkspace = async (explicitDir?: string) => {
    try {
      const dir = explicitDir ?? (await api.pickDirectory());
      if (!dir) return;
      setScanning(true);
      const scanned = await api.addWorkspaceDir(dir);
      const updatedSettings = await api.getSettings();
      setSettings(updatedSettings);
      setProjects(scanned);
      if (!selectedProjectPath && scanned.length > 0) {
        setSelectedProjectPath(scanned[0].path);
      }
      showToast(`Scanned ${scanned.length} project(s)`);
      void refreshPortStatus();
    } catch (err) {
      showToast(`Failed to add folder: ${String(err)}`);
    } finally {
      setScanning(false);
    }
  };

  const handleRemoveWorkspace = async (dir: string) => {
    try {
      const scanned = await api.removeWorkspaceDir(dir);
      const updatedSettings = await api.getSettings();
      setSettings(updatedSettings);
      setProjects(scanned);
      showToast("Removed workspace folder");
      void refreshPortStatus();
    } catch (err) {
      showToast(`Error: ${String(err)}`);
    }
  };

  const handleRefresh = async () => {
    setScanning(true);
    try {
      const scanned = await api.scanProjects();
      setProjects(scanned);
      showToast(`Found ${scanned.length} project(s)`);
      await refreshPortStatus();
    } finally {
      setScanning(false);
    }
  };

  const handleToggleFavorite = async (projectPath: string) => {
    const updated = await api.toggleFavorite(projectPath);
    setSettings(updated);
  };

  const launchActionNow = async (
    project: ProjectInfo,
    action: ProjectAction,
  ) => {
    const key = makeProcessKey(project.path, action.id);
    setSelectedProjectPath(project.path);
    setActiveLogKey(key);
    setLogsByKey((prev) => ({ ...prev, [key]: [] }));

    try {
      const snap = await api.startAction(project.path, action.id);
      setProcessesByKey((prev) => ({ ...prev, [snap.key]: snap }));
      const updatedSettings = await api.getSettings();
      setSettings(updatedSettings);
      setTimeout(() => {
        void refreshPortStatus();
      }, 900);
    } catch (err) {
      showToast(`Failed to start ${action.name}: ${String(err)}`);
    }
  };

  const handleStartAction = async (
    project: ProjectInfo,
    action: ProjectAction,
  ) => {
    const key = makeProcessKey(project.path, action.id);
    const alreadyRunning = processesByKey[key]?.status === "running";

    // Pre-launch port conflict check when starting an action that declares/uses ports
    if (!alreadyRunning && (action.ports.length > 0 || action.url)) {
      const latestReport = (await refreshPortStatus()) ?? portReport;
      const blocking = latestReport.conflicts.filter(
        (c) =>
          c.processKey === key &&
          (c.kind === "occupied_by_app" || c.kind === "occupied_by_external"),
      );
      if (blocking.length > 0) {
        setSelectedProjectPath(project.path);
        setPendingConflictLaunch({ project, action, conflicts: blocking });
        return;
      }
    }

    await launchActionNow(project, action);
  };

  const handleStopAction = async (processKey: string) => {
    try {
      await api.stopAction(processKey);
      await refreshPortStatus();
    } catch (err) {
      showToast(`Failed to stop process: ${String(err)}`);
    }
  };

  const handleKillExternalPid = async (pid: number, label: string) => {
    try {
      const updated = await api.killPortProcess(pid);
      setPortReport(updated);
      showToast(`Stopped ${label} (PID ${pid})`);
    } catch (err) {
      showToast(`Could not stop PID ${pid}: ${String(err)}`);
    }
  };

  const handleStopBlocker = async (conflict: PortConflict) => {
    if (conflict.blockerProcessKey) {
      await handleStopAction(conflict.blockerProcessKey);
      showToast(
        `Stopped ${conflict.blockerProjectName ?? "conflicting app"}`,
      );
    } else if (conflict.blockerPid && conflict.blockerPid > 1) {
      await handleKillExternalPid(
        conflict.blockerPid,
        conflict.blockerName ?? `PID ${conflict.blockerPid}`,
      );
    }
  };

  const handleStopBlockerAndRun = async (
    conflict: PortConflict,
    action: ProjectAction,
  ) => {
    const proj = projects.find((p) => p.path === conflict.projectPath);
    if (!proj) return;
    await handleStopBlocker(conflict);
    await new Promise((r) => setTimeout(r, 250));
    await launchActionNow(proj, action);
  };

  const handleStopAll = async () => {
    await api.stopAll();
    showToast("Stopped all running apps");
    await refreshPortStatus();
  };

  const handleClearLogs = async (processKey: string) => {
    await api.clearProcessLogs(processKey);
    setLogsByKey((prev) => ({ ...prev, [processKey]: [] }));
  };

  const handleSaveSettings = async (updated: AppSettings) => {
    const saved = await api.updateSettings(updated);
    setSettings(saved);
    const scanned = await api.scanProjects();
    setProjects(scanned);
    showToast("Settings saved");
    void refreshPortStatus();
  };

  const handleProjectUpdated = (updated: ProjectInfo) => {
    setProjects((prev) =>
      prev.map((p) => (p.path === updated.path ? updated : p)),
    );
    showToast(`Updated devhelper.toml for ${updated.name}`);
    void refreshPortStatus();
  };

  const handleJumpToProject = (projectPath: string) => {
    setNavFilter("all");
    setSelectedStack(null);
    setSearchQuery("");
    setSelectedProjectPath(projectPath);
  };

  return (
    <div className="h-screen w-screen flex bg-[#0b0d12] text-slate-100 overflow-hidden">
      {/* Left Sidebar */}
      <Sidebar
        workspaceDirs={settings.workspaceDirs}
        navFilter={navFilter}
        selectedStack={selectedStack}
        availableStacks={availableStacks}
        counts={counts}
        scanning={scanning}
        onSelectNav={setNavFilter}
        onSelectStack={setSelectedStack}
        onAddWorkspace={() => handleAddWorkspace()}
        onRemoveWorkspace={handleRemoveWorkspace}
        onRefresh={handleRefresh}
        onOpenSkillModal={() => setShowSkillModal(true)}
        onOpenSettings={() => setShowSettingsModal(true)}
      />

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Top Search & Running Bar */}
        <header className="h-14 shrink-0 px-4 border-b border-white/[0.06] bg-[#0d1018]/90 flex items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search apps, stacks, or commands…"
              className="w-full pl-9 pr-14 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-400/50 focus:bg-white/[0.06] transition"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono-code text-slate-500 px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.07]">
              {platform === "macos" ? "⌘K" : "Ctrl+K"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setShowPortsModal(true);
                void refreshPortStatus(true);
              }}
              title="Inspect active localhost ports and conflicts"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                activePortConflicts.some((c) => c.severity === "error")
                  ? "bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border-rose-500/35"
                  : activePortConflicts.length > 0
                    ? "bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border-amber-500/35"
                    : "bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 border-white/[0.08]"
              }`}
            >
              {activePortConflicts.length > 0 ? (
                <>
                  <AlertTriangle
                    className={`w-3.5 h-3.5 ${
                      activePortConflicts.some((c) => c.severity === "error")
                        ? "text-rose-400"
                        : "text-amber-400"
                    }`}
                  />
                  <span>
                    {activePortConflicts.length} port{" "}
                    {activePortConflicts.length === 1
                      ? "conflict"
                      : "conflicts"}
                  </span>
                </>
              ) : (
                <>
                  <Network className="w-3.5 h-3.5 text-slate-400" />
                  <span>Ports</span>
                  {portReport.listeningPorts.length > 0 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-400 tabular-nums">
                      {portReport.listeningPorts.length}
                    </span>
                  )}
                </>
              )}
            </button>

            {runningProcessCount > 0 && (
              <div className="flex items-center gap-2 pl-2.5 pr-1.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-xs font-medium text-emerald-300">
                  {runningProcessCount} running
                </span>
                <button
                  onClick={handleStopAll}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 transition cursor-pointer"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  Stop All
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Empty Onboarding State OR Master-Detail Split */}
        {settings.workspaceDirs.length === 0 ? (
          <main className="flex-1 flex items-center justify-center p-8 overflow-y-auto">
            <div className="max-w-lg w-full text-center space-y-6">
              <div className="mx-auto w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-500/25 via-indigo-600/20 to-emerald-500/15 border border-indigo-400/30 flex items-center justify-center shadow-lg shadow-indigo-950/50">
                <Terminal className="w-7 h-7 text-indigo-300" />
              </div>

              <div>
                <h2 className="text-xl font-semibold text-white tracking-tight">
                  Point DevHelper at Your Projects Folder
                </h2>
                <p className="text-sm text-slate-400 mt-2 leading-relaxed">
                  Automatically detect Node, Electron, Tauri, Rust, Go, Python,
                  and Docker projects — or customize any repo with{" "}
                  <code className="text-indigo-300">devhelper.toml</code> and
                  our AI Agent Skill.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <button
                  onClick={() => handleAddWorkspace()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-indigo-500 hover:bg-indigo-400 text-white shadow-lg shadow-indigo-950/60 transition cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4" />
                  Choose Projects Directory
                </button>
                <button
                  onClick={() => setShowSkillModal(true)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium bg-white/[0.05] hover:bg-white/[0.09] text-slate-200 border border-white/10 transition cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-indigo-300" />
                  Explore AI Agent Skill
                </button>
              </div>

              {suggestedWorkspaces.length > 0 && (
                <div className="pt-2">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-slate-500 mb-2.5">
                    Detected Folders on This Machine
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {suggestedWorkspaces.map((ws) => (
                      <button
                        key={ws.path}
                        onClick={() => handleAddWorkspace(ws.path)}
                        className="inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs bg-[#121622] hover:bg-[#171d2c] border border-white/[0.08] hover:border-indigo-400/40 text-slate-200 transition cursor-pointer"
                      >
                        <FolderPlus className="w-3.5 h-3.5 text-indigo-400" />
                        <span className="font-mono-code">{ws.label}</span>
                        <span className="text-[11px] text-slate-500">
                          ({ws.projectCountHint})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </main>
        ) : (
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* Project List Column */}
            <div className="w-[410px] shrink-0 overflow-y-auto p-3.5 space-y-2.5 bg-[#0b0d12]">
              {filteredProjects.length === 0 ? (
                <div className="py-16 px-4 text-center space-y-2">
                  <p className="text-sm text-slate-300 font-medium">
                    No matching projects
                  </p>
                  <p className="text-xs text-slate-500">
                    Try clearing your search or stack filter, or adjust scan
                    depth in Settings.
                  </p>
                </div>
              ) : (
                filteredProjects.map((proj) => {
                  const primary =
                    proj.actions.find((a) => a.primary) ?? proj.actions[0];
                  return (
                    <ProjectCard
                      key={proj.path}
                      project={proj}
                      selected={selectedProject?.path === proj.path}
                      isFavorite={settings.favorites.includes(proj.path)}
                      processesByKey={processesByKey}
                      conflicts={conflictsByProject.get(proj.path) ?? []}
                      listeningPorts={portReport.listeningPorts}
                      onSelect={() => setSelectedProjectPath(proj.path)}
                      onToggleFavorite={() => handleToggleFavorite(proj.path)}
                      onStartPrimary={() =>
                        primary && handleStartAction(proj, primary)
                      }
                      onStopPrimary={handleStopAction}
                      onOpenUrl={(url) =>
                        api.openInBrowser(url).catch(console.error)
                      }
                    />
                  );
                })
              )}
            </div>

            {/* Right Detail & Live Console Panel */}
            {selectedProject ? (
              <ProjectDetailPanel
                project={selectedProject}
                platform={platform}
                isFavorite={settings.favorites.includes(selectedProject.path)}
                processesByKey={processesByKey}
                logsByKey={logsByKey}
                projectConflicts={
                  conflictsByProject.get(selectedProject.path) ?? []
                }
                listeningPorts={portReport.listeningPorts}
                activeLogKey={activeLogKey}
                onSelectLogKey={setActiveLogKey}
                onToggleFavorite={() =>
                  handleToggleFavorite(selectedProject.path)
                }
                onStartAction={(action) =>
                  handleStartAction(selectedProject, action)
                }
                onStopAction={handleStopAction}
                onStopBlocker={handleStopBlocker}
                onStopBlockerAndRun={handleStopBlockerAndRun}
                onJumpToProject={handleJumpToProject}
                onOpenPortsModal={() => {
                  setShowPortsModal(true);
                  void refreshPortStatus(true);
                }}
                onClearLogs={handleClearLogs}
                onOpenFolder={() =>
                  api.openFolder(selectedProject.path).catch(console.error)
                }
                onOpenTerminal={() =>
                  api.openInTerminal(selectedProject.path).catch(console.error)
                }
                onOpenUrl={(url) =>
                  api.openInBrowser(url).catch(console.error)
                }
                onOpenConfigEditor={() => setShowConfigModal(true)}
                onInstallSkillForProject={() => setShowSkillModal(true)}
              />
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-slate-500 border-l border-white/[0.06]">
                Select a project to inspect commands and view live output.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modals */}
      {showConfigModal && selectedProject && (
        <ConfigEditorModal
          project={selectedProject}
          onClose={() => setShowConfigModal(false)}
          onSaved={handleProjectUpdated}
        />
      )}

      {showSkillModal && (
        <SkillModal
          selectedProject={selectedProject}
          onClose={() => setShowSkillModal(false)}
          onNotify={showToast}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          settings={settings}
          platform={platform}
          onClose={() => setShowSettingsModal(false)}
          onSave={handleSaveSettings}
        />
      )}

      {showPortsModal && (
        <PortsModal
          report={portReport}
          projects={projects}
          refreshing={refreshingPorts}
          onRefresh={() => void refreshPortStatus(true)}
          onClose={() => setShowPortsModal(false)}
          onStopManagedProcess={handleStopAction}
          onKillExternalPid={handleKillExternalPid}
          onJumpToProject={handleJumpToProject}
          onOpenUrl={(url) => api.openInBrowser(url).catch(console.error)}
        />
      )}

      {pendingConflictLaunch && (
        <PortConflictPromptModal
          project={pendingConflictLaunch.project}
          action={pendingConflictLaunch.action}
          conflicts={pendingConflictLaunch.conflicts}
          onCancel={() => setPendingConflictLaunch(null)}
          onStartAnyway={() => {
            const { project, action } = pendingConflictLaunch;
            setPendingConflictLaunch(null);
            void launchActionNow(project, action);
          }}
          onStopBlockersAndStart={async () => {
            const { project, action, conflicts } = pendingConflictLaunch;
            const stoppedKeys = new Set<string>();
            const stoppedPids = new Set<number>();
            for (const c of conflicts) {
              if (c.blockerProcessKey && !stoppedKeys.has(c.blockerProcessKey)) {
                stoppedKeys.add(c.blockerProcessKey);
                await handleStopAction(c.blockerProcessKey);
              } else if (
                c.blockerPid &&
                c.blockerPid > 1 &&
                !stoppedPids.has(c.blockerPid)
              ) {
                stoppedPids.add(c.blockerPid);
                await handleKillExternalPid(
                  c.blockerPid,
                  c.blockerName ?? `PID ${c.blockerPid}`,
                );
              }
            }
            setPendingConflictLaunch(null);
            await new Promise((r) => setTimeout(r, 250));
            await launchActionNow(project, action);
          }}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-xl bg-[#181e2d] border border-indigo-400/35 text-xs text-slate-100 shadow-xl shadow-black/50">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
