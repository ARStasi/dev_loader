import { useEffect, useState } from "react";
import { Check, Copy, Download, FolderGit2, Globe, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";
import type { ProjectInfo } from "../types";

interface SkillModalProps {
  selectedProject: ProjectInfo | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const QUICK_PROMPT =
  "Use the devhelper-config skill to inspect this repository and generate or update a cross-platform devhelper.toml in the project root with accurate local start, test, and build commands for macOS and Windows.";

export function SkillModal({
  selectedProject,
  onClose,
  onNotify,
}: SkillModalProps) {
  const [skillContent, setSkillContent] = useState("");
  const [copiedSkill, setCopiedSkill] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [installedMsg, setInstalledMsg] = useState<string | null>(null);

  useEffect(() => {
    api.getSkillContent().then(setSkillContent).catch(console.error);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleInstall = async (target: string, projectPath?: string) => {
    setInstalling(target);
    try {
      const res = await api.installSkill(target, projectPath);
      const msg = `Installed to ${res.path}`;
      setInstalledMsg(msg);
      onNotify(msg);
    } catch (err) {
      setInstalledMsg(`Error: ${String(err)}`);
    } finally {
      setInstalling(null);
    }
  };

  const handleCopySkill = async () => {
    await navigator.clipboard.writeText(skillContent);
    setCopiedSkill(true);
    setTimeout(() => setCopiedSkill(false), 1800);
  };

  const handleCopyPrompt = async () => {
    await navigator.clipboard.writeText(QUICK_PROMPT);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-6">
      <div className="w-full max-w-3xl rounded-2xl bg-[#111520] border border-white/10 shadow-2xl flex flex-col max-h-[86vh] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-indigo-300" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                DevHelper AI Agent Skill (SKILL.md)
              </h3>
              <p className="text-xs text-slate-400">
                Let Claude Code, Codex, Antigravity, or Cursor auto-configure any repo with a cross-platform{" "}
                <code className="text-indigo-300">devhelper.toml</code>.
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

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Install Buttons */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl border border-white/[0.08] bg-[#0c1018] p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Globe className="w-3.5 h-3.5 text-indigo-400" />
                Install Globally (all your repos)
              </div>
              <p className="text-[11px] text-slate-400">
                Install once so your coding agents automatically know how to generate{" "}
                <code className="text-slate-300">devhelper.toml</code> in any project.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => handleInstall("global-agents")}
                  disabled={installing !== null}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border border-indigo-400/30 transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  ~/.agents/skills
                </button>
                <button
                  onClick={() => handleInstall("global-claude")}
                  disabled={installing !== null}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/10 transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  ~/.claude/skills
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#0c1018] p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <FolderGit2 className="w-3.5 h-3.5 text-emerald-400" />
                Install in Project{" "}
                {selectedProject ? `(${selectedProject.name})` : "(select a project)"}
              </div>
              <p className="text-[11px] text-slate-400">
                Commit the skill inside a repository so any teammate&apos;s agent can keep{" "}
                <code className="text-slate-300">devhelper.toml</code> updated.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() =>
                    selectedProject &&
                    handleInstall("project-agents", selectedProject.path)
                  }
                  disabled={!selectedProject || installing !== null}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-400/30 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Download className="w-3.5 h-3.5" />
                  .agents/skills
                </button>
                <button
                  onClick={() =>
                    selectedProject &&
                    handleInstall("project-claude", selectedProject.path)
                  }
                  disabled={!selectedProject || installing !== null}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/10 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Download className="w-3.5 h-3.5" />
                  .claude/skills
                </button>
              </div>
            </div>
          </div>

          {installedMsg && (
            <div className="px-3 py-2 rounded-lg bg-emerald-500/12 border border-emerald-500/25 text-xs text-emerald-200 font-mono-code">
              {installedMsg}
            </div>
          )}

          {/* Quick Prompt */}
          <div className="rounded-xl border border-white/[0.08] bg-[#0c1018] p-3.5">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-white">
                Quick Prompt to Run in Any Repo
              </span>
              <button
                onClick={handleCopyPrompt}
                className="inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200 cursor-pointer"
              >
                {copiedPrompt ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Prompt
                  </>
                )}
              </button>
            </div>
            <p className="text-xs text-slate-300 font-mono-code bg-black/30 rounded-lg p-2.5 border border-white/[0.05]">
              {QUICK_PROMPT}
            </p>
          </div>

          {/* Skill Preview */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-300">
                Bundled SKILL.md Contents
              </span>
              <button
                onClick={handleCopySkill}
                className="inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200 cursor-pointer"
              >
                {copiedSkill ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied SKILL.md
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy SKILL.md
                  </>
                )}
              </button>
            </div>
            <pre className="rounded-xl bg-[#080a0f] border border-white/[0.07] p-3.5 font-mono-code text-[11px] leading-relaxed text-slate-300 max-h-64 overflow-y-auto whitespace-pre-wrap">
              {skillContent}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
