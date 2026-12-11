import {
  AlertTriangle,
  ExternalLink,
  FileCode2,
  GitBranch,
  Play,
  Square,
  Star,
} from "lucide-react";
import {
  getStackStyle,
  isActivePortConflict,
  makeProcessKey,
  type ListeningPort,
  type PortConflict,
  type ProcessStateSnapshot,
  type ProjectInfo,
} from "../types";

interface ProjectCardProps {
  project: ProjectInfo;
  selected: boolean;
  isFavorite: boolean;
  processesByKey: Record<string, ProcessStateSnapshot>;
  conflicts: PortConflict[];
  listeningPorts: ListeningPort[];
  onSelect: () => void;
  onToggleFavorite: () => void;
  onStartPrimary: () => void;
  onStopPrimary: (processKey: string) => void;
  onOpenUrl: (url: string) => void;
}

export function ProjectCard({
  project,
  selected,
  isFavorite,
  processesByKey,
  conflicts,
  listeningPorts,
  onSelect,
  onToggleFavorite,
  onStartPrimary,
  onStopPrimary,
  onOpenUrl,
}: ProjectCardProps) {
  const primaryAction =
    project.actions.find((a) => a.primary) ?? project.actions[0];

  // Find any running process belonging to this project
  const runningProcesses = project.actions
    .map((a) => processesByKey[makeProcessKey(project.path, a.id)])
    .filter((p): p is ProcessStateSnapshot => !!p && p.status === "running");

  const primaryProc = primaryAction
    ? processesByKey[makeProcessKey(project.path, primaryAction.id)]
    : undefined;
  const isPrimaryRunning = primaryProc?.status === "running";
  const isAnyRunning = runningProcesses.length > 0;

  const activeConflicts = conflicts.filter(isActivePortConflict);
  const topConflict = activeConflicts[0];
  const hasErrorConflict = activeConflicts.some((c) => c.severity === "error");

  const projectListeningPorts = listeningPorts.filter(
    (lp) => lp.managedProjectPath === project.path,
  );

  const activeUrl =
    runningProcesses.flatMap((p) => p.detectedUrls)[0] ??
    (projectListeningPorts[0]
      ? `http://localhost:${projectListeningPorts[0].port}`
      : null) ??
    (isPrimaryRunning ? primaryAction?.url : null);

  const displayBadges =
    project.tags.length > 0 ? project.tags : project.stacks;

  const displayPort =
    projectListeningPorts[0]?.port ?? primaryAction?.ports?.[0] ?? null;

  return (
    <div
      onClick={onSelect}
      className={`group rounded-xl border p-3.5 transition cursor-pointer ${
        selected
          ? "bg-[#151a26] border-indigo-400/45 shadow-lg shadow-indigo-950/30"
          : hasErrorConflict
            ? "bg-[#191118] border-rose-500/35 hover:border-rose-400/55"
            : topConflict
              ? "bg-[#171514] border-amber-500/30 hover:border-amber-400/50"
              : isAnyRunning
                ? "bg-[#111621] border-emerald-500/25 hover:border-emerald-400/45"
                : "bg-[#11141d] border-white/[0.06] hover:border-white/[0.14] hover:bg-[#141824]"
      }`}
    >
      {/* Top Row: Name + Badges + Controls */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {isAnyRunning && (
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
              </span>
            )}
            <h3 className="text-sm font-semibold text-white truncate">
              {project.name}
            </h3>
            {project.hasConfig && !project.configError && (
              <span
                title="Configured via devhelper.toml"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-400/25 shrink-0"
              >
                <FileCode2 className="w-2.5 h-2.5" />
                toml
              </span>
            )}
            {project.configError && (
              <span
                title={project.configError}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-500/15 text-rose-300 border border-rose-400/25 shrink-0"
              >
                <AlertTriangle className="w-2.5 h-2.5" />
                config error
              </span>
            )}
            {topConflict && (
              <span
                title={topConflict.summary}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border shrink-0 ${
                  hasErrorConflict
                    ? "bg-rose-500/15 text-rose-200 border-rose-500/35"
                    : "bg-amber-500/15 text-amber-200 border-amber-500/35"
                }`}
              >
                <AlertTriangle className="w-2.5 h-2.5" />
                {topConflict.port
                  ? `:${topConflict.port} ${
                      hasErrorConflict ? "conflict" : "in use"
                    }`
                  : "port conflict"}
              </span>
            )}
          </div>

          {topConflict ? (
            <p className="text-[11px] text-amber-200/85 truncate mt-0.5">
              {topConflict.summary}
            </p>
          ) : (
            project.description && (
              <p className="text-xs text-slate-400 truncate mt-0.5">
                {project.description}
              </p>
            )
          )}
        </div>

        {/* Right Quick Controls */}
        <div
          className="flex items-center gap-1.5 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={onToggleFavorite}
            title={isFavorite ? "Remove from favorites" : "Pin to favorites"}
            className={`p-1.5 rounded-lg transition cursor-pointer ${
              isFavorite
                ? "text-amber-400 bg-amber-500/10 hover:bg-amber-500/20"
                : "text-slate-500 opacity-0 group-hover:opacity-100 hover:text-amber-300 hover:bg-white/[0.06]"
            }`}
          >
            <Star
              className="w-3.5 h-3.5"
              fill={isFavorite ? "currentColor" : "none"}
            />
          </button>

          {activeUrl && (
            <button
              onClick={() => onOpenUrl(activeUrl)}
              title={`Open ${activeUrl}`}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 border border-sky-400/25 transition cursor-pointer"
            >
              <ExternalLink className="w-3 h-3" />
            </button>
          )}

          {primaryAction &&
            (isPrimaryRunning && primaryProc ? (
              <button
                onClick={() => onStopPrimary(primaryProc.key)}
                title={`Stop ${primaryAction.name}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 border border-rose-500/30 transition cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                onClick={onStartPrimary}
                title={`Start: ${primaryAction.resolvedCommand}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-500/30 transition cursor-pointer"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>Start</span>
              </button>
            ))}
        </div>
      </div>

      {/* Bottom Row: Stack Pills, Branch & Command Preview */}
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {displayBadges.slice(0, 4).map((stack) => {
            const st = getStackStyle(stack);
            return (
              <span
                key={stack}
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${st.bg} ${st.text} ${st.border}`}
              >
                {st.label}
              </span>
            );
          })}
          {displayPort && !topConflict && (
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono-code border ${
                projectListeningPorts.length > 0
                  ? "bg-emerald-500/12 text-emerald-300 border-emerald-500/25"
                  : "bg-white/[0.04] text-slate-400 border-white/[0.06]"
              }`}
            >
              :{displayPort}
            </span>
          )}
          {project.gitBranch && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-slate-400 bg-white/[0.04] border border-white/[0.06] font-mono-code">
              <GitBranch className="w-2.5 h-2.5 text-slate-500" />
              {project.gitBranch}
            </span>
          )}
        </div>

        {primaryAction && (
          <span className="font-mono-code text-[11px] text-slate-500 truncate max-w-[200px]">
            {primaryAction.resolvedCommand}
          </span>
        )}
      </div>
    </div>
  );
}
