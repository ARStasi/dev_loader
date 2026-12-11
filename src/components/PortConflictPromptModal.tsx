import { useEffect, useState } from "react";
import { AlertTriangle, Play, Square, X } from "lucide-react";
import type { PortConflict, ProjectAction, ProjectInfo } from "../types";

interface PortConflictPromptModalProps {
  project: ProjectInfo;
  action: ProjectAction;
  conflicts: PortConflict[];
  onCancel: () => void;
  onStartAnyway: () => void;
  onStopBlockersAndStart: () => Promise<void>;
}

export function PortConflictPromptModal({
  project,
  action,
  conflicts,
  onCancel,
  onStartAnyway,
  onStopBlockersAndStart,
}: PortConflictPromptModalProps) {
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !resolving) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, resolving]);

  const handleResolveAndStart = async () => {
    setResolving(true);
    try {
      await onStopBlockersAndStart();
    } finally {
      setResolving(false);
    }
  };

  const primaryPort = conflicts[0]?.port;
  const hasStoppableBlocker = conflicts.some(
    (c) => c.blockerProcessKey || (c.blockerPid && c.blockerPid > 1),
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-2xl bg-[#111520] border border-amber-500/30 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between bg-amber-500/[0.06]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-300">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                {primaryPort
                  ? `Port :${primaryPort} Is Already In Use`
                  : "Localhost Port Conflict Detected"}
              </h3>
              <p className="text-[11px] text-slate-400">
                Starting <span className="text-slate-200">{project.name}</span>{" "}
                ({action.name}) may fail to bind its port.
              </p>
            </div>
          </div>
          <button
            onClick={onCancel}
            disabled={resolving}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.07] cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          {conflicts.map((c) => (
            <div
              key={c.id}
              className="rounded-xl border border-white/[0.08] bg-[#0b0f17] p-3.5 space-y-1.5"
            >
              <div className="flex items-center gap-2 flex-wrap">
                {c.port && (
                  <span className="px-1.5 py-0.5 rounded font-mono-code text-[11px] font-semibold bg-amber-500/15 text-amber-200 border border-amber-500/30">
                    :{c.port}
                  </span>
                )}
                <span className="text-xs font-medium text-white">
                  {c.blockerProjectName
                    ? `${c.blockerProjectName} (${c.blockerActionName ?? "Running"})`
                    : `${c.blockerName ?? "External Process"}${
                        c.blockerPid ? ` · PID ${c.blockerPid}` : ""
                      }`}
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-400">
                  {c.blockerProcessKey ? "DevHelper app" : "External"}
                </span>
              </div>
              {c.blockerCommand && (
                <p
                  title={c.blockerCommand}
                  className="font-mono-code text-[11px] text-slate-400 truncate"
                >
                  {c.blockerCommand}
                </p>
              )}
            </div>
          ))}

          <p className="text-[11px] text-slate-400 leading-relaxed">
            You can stop the conflicting process first and launch cleanly, or
            start anyway if this tool automatically picks another port.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.07] bg-[#0e121b] flex items-center justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={resolving}
            className="px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-white/[0.06] transition cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={onStartAnyway}
            disabled={resolving}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 transition cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3 h-3 fill-current" />
            Start Anyway
          </button>
          {hasStoppableBlocker && (
            <button
              onClick={handleResolveAndStart}
              disabled={resolving}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500 hover:bg-amber-400 text-slate-950 transition cursor-pointer disabled:opacity-50"
            >
              <Square className="w-3 h-3 fill-current" />
              {resolving ? "Stopping & Starting…" : "Stop Blocker & Start"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
