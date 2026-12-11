import {
  AlertTriangle,
  FolderPlus,
  FolderOpen,
  Layers,
  Play,
  RefreshCw,
  Settings,
  Sparkles,
  Star,
  FileCode2,
  Trash2,
} from "lucide-react";
import { getStackStyle } from "../types";

export type NavFilter =
  | "all"
  | "running"
  | "conflicts"
  | "favorites"
  | "configured";

interface SidebarProps {
  workspaceDirs: string[];
  navFilter: NavFilter;
  selectedStack: string | null;
  availableStacks: { stack: string; count: number }[];
  counts: {
    all: number;
    running: number;
    conflicts: number;
    favorites: number;
    configured: number;
  };
  scanning: boolean;
  onSelectNav: (nav: NavFilter) => void;
  onSelectStack: (stack: string | null) => void;
  onAddWorkspace: () => void;
  onRemoveWorkspace: (dir: string) => void;
  onRefresh: () => void;
  onOpenSkillModal: () => void;
  onOpenSettings: () => void;
}

function shortenPath(fullPath: string): string {
  const parts = fullPath.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length <= 2) return fullPath;
  return `…/${parts.slice(-2).join("/")}`;
}

export function Sidebar({
  workspaceDirs,
  navFilter,
  selectedStack,
  availableStacks,
  counts,
  scanning,
  onSelectNav,
  onSelectStack,
  onAddWorkspace,
  onRemoveWorkspace,
  onRefresh,
  onOpenSkillModal,
  onOpenSettings,
}: SidebarProps) {
  const navItems: {
    id: NavFilter;
    label: string;
    icon: React.ReactNode;
    count: number;
    accent?: "emerald" | "amber";
  }[] = [
    {
      id: "all",
      label: "All Apps",
      icon: <Layers className="w-4 h-4" />,
      count: counts.all,
    },
    {
      id: "running",
      label: "Running",
      icon: <Play className="w-4 h-4" />,
      count: counts.running,
      accent: counts.running > 0 ? "emerald" : undefined,
    },
    {
      id: "conflicts",
      label: "Port Conflicts",
      icon: <AlertTriangle className="w-4 h-4" />,
      count: counts.conflicts,
      accent: counts.conflicts > 0 ? "amber" : undefined,
    },
    {
      id: "favorites",
      label: "Favorites",
      icon: <Star className="w-4 h-4" />,
      count: counts.favorites,
    },
    {
      id: "configured",
      label: "Configured",
      icon: <FileCode2 className="w-4 h-4" />,
      count: counts.configured,
    },
  ];

  return (
    <aside className="w-60 shrink-0 border-r border-white/[0.07] bg-[#0e1118] flex flex-col select-none">
      {/* Brand Header */}
      <div className="px-4 py-4 flex items-center justify-between border-b border-white/[0.06]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500/90 via-indigo-600 to-slate-900 border border-white/15 flex items-center justify-center shadow-sm shadow-indigo-950/50">
            <span className="font-mono-code text-xs font-bold tracking-tighter text-emerald-300">
              &gt;▶
            </span>
          </div>
          <div>
            <h1 className="text-sm font-semibold text-white leading-tight tracking-tight">
              DevHelper
            </h1>
            <p className="text-[11px] text-slate-400 leading-tight">
              Local App Launcher
            </p>
          </div>
        </div>
        <button
          onClick={onRefresh}
          disabled={scanning}
          title="Rescan workspace folders"
          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.07] transition cursor-pointer disabled:opacity-40"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${scanning ? "animate-spin text-indigo-400" : ""}`}
          />
        </button>
      </div>

      {/* Main Scrollable Sidebar Content */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {/* Views */}
        <div>
          <div className="px-2 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Views
          </div>
          <nav className="space-y-0.5">
            {navItems.map((item) => {
              const active = navFilter === item.id && selectedStack === null;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    onSelectNav(item.id);
                    onSelectStack(null);
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition cursor-pointer ${
                    active
                      ? "bg-indigo-500/15 text-indigo-200 font-medium border border-indigo-400/20"
                      : "text-slate-300 hover:bg-white/[0.05] hover:text-white border border-transparent"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      className={
                        item.accent === "emerald"
                          ? "text-emerald-400"
                          : item.accent === "amber"
                            ? "text-amber-400"
                            : active
                              ? "text-indigo-300"
                              : "text-slate-400"
                      }
                    >
                      {item.icon}
                    </span>
                    {item.label}
                  </span>
                  <span
                    className={`text-[11px] px-1.5 py-0.5 rounded-full font-medium tabular-nums ${
                      item.accent === "emerald"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : item.accent === "amber"
                          ? "bg-amber-500/20 text-amber-300"
                          : active
                            ? "bg-indigo-500/25 text-indigo-200"
                            : "text-slate-500"
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Stacks */}
        {availableStacks.length > 0 && (
          <div>
            <div className="px-2 mb-1.5 flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Stacks
              </span>
              {selectedStack && (
                <button
                  onClick={() => onSelectStack(null)}
                  className="text-[10px] text-indigo-400 hover:text-indigo-300 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5 px-1.5">
              {availableStacks.map(({ stack, count }) => {
                const style = getStackStyle(stack);
                const active = selectedStack === stack;
                return (
                  <button
                    key={stack}
                    onClick={() => onSelectStack(active ? null : stack)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border transition cursor-pointer ${
                      active
                        ? `${style.bg} ${style.text} ${style.border} ring-1 ring-white/25`
                        : "bg-white/[0.03] text-slate-300 border-white/[0.07] hover:bg-white/[0.07]"
                    }`}
                  >
                    <span>{style.label}</span>
                    <span className="text-[10px] opacity-60">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Workspace Folders */}
        <div>
          <div className="px-2 mb-1.5 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Project Folders
            </span>
            <button
              onClick={onAddWorkspace}
              title="Add project folder"
              className="text-slate-400 hover:text-indigo-300 p-0.5 rounded hover:bg-white/[0.06] transition cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>
          {workspaceDirs.length === 0 ? (
            <button
              onClick={onAddWorkspace}
              className="w-full px-2.5 py-2 rounded-lg border border-dashed border-white/15 text-xs text-slate-400 hover:text-white hover:border-indigo-400/50 hover:bg-indigo-500/5 flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              Add Folder
            </button>
          ) : (
            <div className="space-y-1">
              {workspaceDirs.map((dir) => (
                <div
                  key={dir}
                  title={dir}
                  className="group flex items-center justify-between px-2 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-white/[0.05] transition"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <FolderOpen className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                    <span className="truncate font-mono-code text-[11px]">
                      {shortenPath(dir)}
                    </span>
                  </span>
                  <button
                    onClick={() => onRemoveWorkspace(dir)}
                    title="Remove folder"
                    className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
              <button
                onClick={onAddWorkspace}
                className="w-full mt-1 px-2 py-1.5 rounded-lg text-[11px] text-slate-400 hover:text-indigo-300 hover:bg-white/[0.04] flex items-center gap-1.5 transition cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                Add another folder…
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Footer Utilities */}
      <div className="p-2.5 border-t border-white/[0.06] space-y-1">
        <button
          onClick={onOpenSkillModal}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-indigo-200 bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-400/20 transition cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-indigo-300" />
          <span>AI Agent Skill</span>
        </button>
        <button
          onClick={onOpenSettings}
          className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-white/[0.05] transition cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Settings & Tray</span>
        </button>
      </div>
    </aside>
  );
}
