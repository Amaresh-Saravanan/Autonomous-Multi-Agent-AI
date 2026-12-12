import { ArrowUp, Circle, Diamond, TriangleAlert } from "lucide-react";

export type SeverityClass = "critical" | "high" | "medium" | "low";

export function severityClass(sev: number): SeverityClass {
  if (sev >= 0.85) return "critical";
  if (sev >= 0.7) return "high";
  if (sev >= 0.4) return "medium";
  return "low";
}

export const SEVERITY_COLOR: Record<SeverityClass, string> = {
  low: "var(--sev-low)",
  medium: "var(--sev-moderate)",
  high: "var(--sev-high)",
  critical: "var(--sev-critical)",
};

export const SEVERITY_LABEL: Record<SeverityClass, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};

export const SEVERITY_GLYPH: Record<SeverityClass, string> = {
  critical: "▲",
  high: "↑",
  medium: "◆",
  low: "●",
};

// Severity is never encoded by color alone (UX_DESIGN §6): each level carries
// its own icon shape plus a text label.
export default function SeverityBadge({
  level,
  inline = false,
  suffix,
}: {
  level: SeverityClass;
  inline?: boolean;
  suffix?: string;
}) {
  const color = SEVERITY_COLOR[level];
  const Icon =
    level === "critical"
      ? TriangleAlert
      : level === "high"
      ? ArrowUp
      : level === "medium"
      ? Diamond
      : Circle;

  if (inline) {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 font-console-label-caps text-[11px] font-semibold uppercase tracking-[0.08em]"
        style={{ color }}
      >
        <span aria-hidden="true">{SEVERITY_GLYPH[level]}</span>
        <span>{SEVERITY_LABEL[level]}</span>
        {suffix ? <span>· {suffix}</span> : null}
      </span>
    );
  }

  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-console-label-caps text-[10px] font-semibold uppercase tracking-[0.1em]"
      style={{
        color,
        borderColor: `color-mix(in srgb, ${color} 45%, transparent)`,
        background: `color-mix(in srgb, ${color} 14%, transparent)`,
      }}
    >
      <Icon className="h-[11px] w-[11px]" strokeWidth={2} aria-hidden />
      {SEVERITY_LABEL[level]}
    </span>
  );
}
