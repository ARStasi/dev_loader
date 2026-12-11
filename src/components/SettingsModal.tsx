import { useEffect, useState } from "react";
import { Settings, X } from "lucide-react";
import type { AppSettings } from "../types";

interface SettingsModalProps {
  settings: AppSettings;
  platform: string;
  onClose: () => void;
  onSave: (updated: AppSettings) => Promise<void>;
}

export function SettingsModal({
  settings,
  platform,
  onClose,
  onSave,
}: SettingsModalProps) {
  const [trayEnabled, setTrayEnabled] = useState(settings.trayEnabled);
  const [closeToTray, setCloseToTray] = useState(settings.closeToTray);
  const [scanDepth, setScanDepth] = useState(settings.scanDepth || 1);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        ...settings,
        trayEnabled,
        closeToTray: trayEnabled ? closeToTray : false,
        scanDepth,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl bg-[#111520] border border-white/10 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-indigo-400" />
            <h3 className="text-sm font-semibold text-white">
              Settings & System Tray
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.07] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Tray Toggle */}
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-xs font-semibold text-white">
                {platform === "macos"
                  ? "Show Menubar Quick-Switcher"
                  : "Show System Tray Quick-Switcher"}
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Start favorite apps or stop running services directly from your{" "}
                {platform === "macos" ? "macOS menubar" : "system tray"}.
              </p>
            </div>
            <input
              type="checkbox"
              checked={trayEnabled}
              onChange={(e) => setTrayEnabled(e.target.checked)}
              className="mt-1 h-4 w-4 accent-indigo-500 cursor-pointer"
            />
          </label>

          {/* Close to tray */}
          <label
            className={`flex items-start justify-between gap-4 ${
              trayEnabled ? "cursor-pointer" : "opacity-45 cursor-not-allowed"
            }`}
          >
            <div>
              <div className="text-xs font-semibold text-white">
                Keep Running in Background on Window Close
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Closing the window hides DevHelper to the tray while keeping
                your local apps running. Quit from the tray menu to stop all apps.
              </p>
            </div>
            <input
              type="checkbox"
              checked={trayEnabled && closeToTray}
              disabled={!trayEnabled}
              onChange={(e) => setCloseToTray(e.target.checked)}
              className="mt-1 h-4 w-4 accent-indigo-500 cursor-pointer"
            />
          </label>

          {/* Scan depth */}
          <div>
            <div className="text-xs font-semibold text-white mb-1">
              Folder Scan Depth
            </div>
            <p className="text-[11px] text-slate-400 mb-2">
              How deep inside each workspace folder DevHelper looks for projects.
            </p>
            <div className="grid grid-cols-2 gap-2">
              {[
                {
                  val: 1,
                  title: "Depth 1 (Direct)",
                  sub: "~/projects/my-app",
                },
                {
                  val: 2,
                  title: "Depth 2 (Grouped)",
                  sub: "~/projects/work/my-app",
                },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setScanDepth(opt.val)}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    scanDepth === opt.val
                      ? "bg-indigo-500/15 border-indigo-400/40 text-white"
                      : "bg-[#0c1018] border-white/[0.07] text-slate-300 hover:border-white/15"
                  }`}
                >
                  <div className="text-xs font-medium">{opt.title}</div>
                  <div className="text-[10px] font-mono-code text-slate-400 mt-0.5">
                    {opt.sub}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.07] flex justify-end gap-2 bg-[#0e121b]">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-white/[0.06] cursor-pointer"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-1.5 rounded-lg text-xs font-medium bg-indigo-500 hover:bg-indigo-400 text-white transition cursor-pointer disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </div>
    </div>
  );
}
