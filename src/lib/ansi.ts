export interface AnsiSegment {
  text: string;
  className?: string;
}

const FG_COLORS: Record<number, string> = {
  30: "text-slate-500",
  31: "text-rose-400",
  32: "text-emerald-400",
  33: "text-amber-300",
  34: "text-sky-400",
  35: "text-fuchsia-400",
  36: "text-cyan-300",
  37: "text-slate-200",
  90: "text-slate-500",
  91: "text-rose-300",
  92: "text-emerald-300",
  93: "text-yellow-200",
  94: "text-blue-300",
  95: "text-purple-300",
  96: "text-cyan-200",
  97: "text-white",
};

const ANSI_RE = /\x1b\[([0-9;]*)m/g;

export function parseAnsi(input: string): AnsiSegment[] {
  const segments: AnsiSegment[] = [];
  let lastIndex = 0;
  let fg = "";
  let bold = false;
  let dim = false;

  let match: RegExpExecArray | null;
  ANSI_RE.lastIndex = 0;

  while ((match = ANSI_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      const chunk = input.slice(lastIndex, match.index);
      segments.push({
        text: chunk,
        className: [fg, bold ? "font-semibold" : "", dim ? "opacity-65" : ""]
          .filter(Boolean)
          .join(" ") || undefined,
      });
    }

    const codes = (match[1] || "0")
      .split(";")
      .map((n) => parseInt(n, 10))
      .filter((n) => !Number.isNaN(n));

    for (const code of codes) {
      if (code === 0) {
        fg = "";
        bold = false;
        dim = false;
      } else if (code === 1) {
        bold = true;
      } else if (code === 2) {
        dim = true;
      } else if (code === 22) {
        bold = false;
        dim = false;
      } else if (code === 39) {
        fg = "";
      } else if (FG_COLORS[code]) {
        fg = FG_COLORS[code];
      }
    }

    lastIndex = ANSI_RE.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({
      text: input.slice(lastIndex),
      className: [fg, bold ? "font-semibold" : "", dim ? "opacity-65" : ""]
        .filter(Boolean)
        .join(" ") || undefined,
    });
  }

  return segments.length > 0 ? segments : [{ text: input }];
}

export function stripAnsi(input: string): string {
  return input.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
}
