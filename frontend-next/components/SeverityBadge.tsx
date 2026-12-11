export type SeverityClass = "critical" | "high" | "medium" | "low";

export function severityClass(sev: number): SeverityClass {
  if (sev >= 0.85) return "critical";
  if (sev >= 0.5) return "high";
  if (sev >= 0.25) return "medium";
  return "low";
}

export const SEVERITY_COLOR: Record<SeverityClass, string> = {
  critical: "var(--sev-critical)",
  high: "var(--sev-high)",
  medium: "var(--sev-moderate)",
  low: "var(--sev-low)",
};

export const SEVERITY_META: Record<
  SeverityClass,
  { shape: string; label: string; color: string }
> = {
  critical: { shape: "▲", label: "Critical", color: "var(--sev-critical)" },
  high: { shape: "↑", label: "High", color: "var(--sev-high)" },
  medium: { shape: "◆", label: "Medium", color: "var(--sev-moderate)" },
  low: { shape: "●", label: "Low", color: "var(--sev-low)" },
};

// Severity is never encoded by color alone: each level carries a distinct
// geometric shape (▲ critical, ↑ high, ◆ medium, ● low), text label, and color.
export default function SeverityBadge({
  level,
  compact = false,
}: {
  level: SeverityClass;
  compact?: boolean;
}) {
  const meta = SEVERITY_META[level];
  return (
    <span
      aria-label={compact ? meta.label : undefined}
      className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 font-console-data-tabular text-[12px] font-medium uppercase tracking-[0.08em]"
      style={{
        color: meta.color,
        borderColor: `color-mix(in srgb, ${meta.color} 55%, transparent)`,
        background: `color-mix(in srgb, ${meta.color} 12%, transparent)`,
      }}
    >
      <span aria-hidden="true">{meta.shape}</span>
      {!compact && <span>{meta.label}</span>}
    </span>
  );
}
