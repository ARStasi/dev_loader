import { useEffect, useState } from "react";
import { AlertTriangle, FileCode2, Save, X } from "lucide-react";
import { api } from "../lib/api";
import type { ProjectInfo } from "../types";

interface ConfigEditorModalProps {
  project: ProjectInfo;
  onClose: () => void;
  onSaved: (updated: ProjectInfo) => void;
}

export function ConfigEditorModal({
  project,
  onClose,
  onSaved,
}: ConfigEditorModalProps) {
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (!project.hasConfig) {
          await api.createProjectConfig(project.path);
        }
        const raw = await api.readProjectConfig(project.path);
        if (active) {
          setContent(raw);
          setLoading(false);
        }
      } catch (err) {
        if (active) {
          setError(String(err));
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [project.path, project.hasConfig]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.saveProjectConfig(project.path, content);
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-6">
      <div className="w-full max-w-2xl rounded-2xl bg-[#111520] border border-white/10 shadow-2xl flex flex-col max-h-[85vh] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <FileCode2 className="w-4 h-4 text-indigo-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                devhelper.toml — {project.name}
              </h3>
              <p className="text-[11px] font-mono-code text-slate-400">
                {project.path}/devhelper.toml
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.07] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 flex-1 flex flex-col min-h-0 gap-3">
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-500/12 border border-rose-500/30 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="font-mono-code">{error}</span>
            </div>
          )}

          {loading ? (
            <div className="py-16 text-center text-xs text-slate-400">
              Loading devhelper.toml…
            </div>
          ) : (
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              spellCheck={false}
              className="w-full h-96 flex-1 rounded-xl bg-[#090c12] border border-white/10 p-3.5 font-mono-code text-xs leading-relaxed text-slate-100 focus:outline-none focus:border-indigo-400/60 resize-none"
            />
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.07] flex items-center justify-between bg-[#0e121b]">
          <span className="text-[11px] text-slate-400">
            Supports <code className="text-slate-300">command</code>,{" "}
            <code className="text-slate-300">macos</code>,{" "}
            <code className="text-slate-300">windows</code>,{" "}
            <code className="text-slate-300">cwd</code>,{" "}
            <code className="text-slate-300">url</code>,{" "}
            <code className="text-slate-300">ports</code>, and{" "}
            <code className="text-slate-300">[actions.env]</code>.
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-white/[0.06] transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving || loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-500 hover:bg-indigo-400 text-white transition cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? "Saving..." : "Save & Reload"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
