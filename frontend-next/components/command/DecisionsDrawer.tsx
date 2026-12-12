"use client";

import SeverityBadge, { SEVERITY_META, severityClass } from "@/components/SeverityBadge";
import type { Recommendation } from "@/lib/types";

export type DrawerSeverityFilter = "all" | "critical" | "high" | "medium";

interface DecisionsDrawerProps {
  open: boolean;
  onToggleOpen: () => void;
  filter: DrawerSeverityFilter;
  onFilterChange: (filter: DrawerSeverityFilter) => void;
  recommendations: Recommendation[];
  selectedRecId: string | null;
  onSelectRec: (recId: string) => void;
  mockMode: boolean;
}

export default function DecisionsDrawer({
  open,
  onToggleOpen,
  filter,
  onFilterChange,
  recommendations,
  selectedRecId,
  onSelectRec,
  mockMode,
}: DecisionsDrawerProps) {
  const counts = {
    all: recommendations.length,
    critical: recommendations.filter((r) => severityClass(r.severity) === "critical").length,
    high: recommendations.filter((r) => severityClass(r.severity) === "high").length,
    medium: recommendations.filter((r) => severityClass(r.severity) === "medium").length,
  };

  const rows = recommendations.filter(
    (r) => filter === "all" || severityClass(r.severity) === filter
  );

  const filterButtons: Array<{
    key: DrawerSeverityFilter;
    label: string;
    count: number;
    shape?: string;
    color?: string;
  }> = [
    { key: "all", label: "All", count: counts.all },
    {
      key: "critical",
      label: "Critical",
      count: counts.critical,
      shape: SEVERITY_META.critical.shape,
      color: SEVERITY_META.critical.color,
    },
    {
      key: "high",
      label: "High",
      count: counts.high,
      shape: SEVERITY_META.high.shape,
      color: SEVERITY_META.high.color,
    },
    {
      key: "medium",
      label: "Medium",
      count: counts.medium,
      shape: SEVERITY_META.medium.shape,
      color: SEVERITY_META.medium.color,
    },
  ];

  return (
    <section
      aria-label="All decisions"
      className={`flex w-full flex-col overflow-hidden rounded-xl border border-[var(--cmd-border-strong)] bg-[color-mix(in_srgb,var(--cmd-surface)_96%,transparent)] shadow-2xl backdrop-blur-md lg:absolute lg:left-4 lg:right-[472px] lg:z-20 lg:w-auto ${
        mockMode ? "lg:bottom-[44px]" : "lg:bottom-4"
      } ${open ? "lg:h-[356px]" : "lg:h-[52px]"}`}
    >
      <div className="flex flex-wrap items-center gap-2.5 border-b border-[var(--cmd-border)] px-3.5 py-2.5 lg:h-[52px] lg:flex-nowrap lg:py-0">
        <b className="text-[16px] text-console-on-surface">All decisions</b>

        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Filter by severity"
        >
          {filterButtons.map((btn) => {
            const active = filter === btn.key;
            return (
              <button
                key={btn.key}
                type="button"
                aria-pressed={active}
                onClick={() => onFilterChange(btn.key)}
                className={`inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[14px] transition-colors ${
                  active
                    ? "font-semibold text-console-on-surface"
                    : "border-[var(--cmd-border-strong)] bg-transparent text-console-on-surface-variant hover:text-console-on-surface"
                }`}
                style={
                  active
                    ? {
                        borderColor: "var(--acc)",
                        background: "color-mix(in srgb, var(--acc) 18%, transparent)",
                      }
                    : undefined
                }
              >
                {btn.shape && (
                  <span style={{ color: btn.color }} aria-hidden="true">
                    {btn.shape}
                  </span>
                )}
                <span>{btn.label}</span>
                <b className="font-console-data-tabular text-[12px]">{btn.count}</b>
              </button>
            );
          })}
        </div>

        <div className="hidden flex-1 lg:block" />

        <div
          className="hidden items-center gap-3 text-[13px] text-console-on-surface-variant xl:flex"
          aria-label="Severity legend"
        >
          {(["critical", "high", "medium", "low"] as const).map((lvl) => (
            <span key={lvl} className="inline-flex items-center gap-1">
              <b style={{ color: SEVERITY_META[lvl].color }} aria-hidden="true">
                {SEVERITY_META[lvl].shape}
              </b>
              <span>{SEVERITY_META[lvl].label}</span>
            </span>
          ))}
        </div>

        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={open}
          className="ml-auto h-[34px] cursor-pointer rounded-lg border border-[var(--cmd-border-strong)] bg-transparent px-3.5 text-[14px] font-semibold text-console-on-surface hover:bg-[var(--cmd-surface-elevated)] lg:ml-0"
        >
          {open ? "Hide table ↓" : "Show table ↑"}
        </button>
      </div>

      {open && (
        <div className="flex-1 overflow-y-auto">
          <div className="hidden h-[38px] grid-cols-[132px_minmax(0,1fr)_64px_140px_100px] items-center gap-x-3 border-b border-[var(--cmd-border)] px-4 font-console-data-tabular text-[11px] tracking-[0.12em] text-console-outline md:grid">
            <span>SEVERITY</span>
            <span>RECOMMENDATION</span>
            <span>AGENT</span>
            <span>CONFIDENCE</span>
            <span>STATUS</span>
          </div>

          {rows.length === 0 ? (
            <div className="px-4 py-6 text-[14px] text-console-on-surface-variant">
              Nothing at this severity.
            </div>
          ) : (
            rows.map((rec) => {
              const isSel = rec.rec_id === selectedRecId;
              const sev = severityClass(rec.severity);
              const confPct = Math.max(0, Math.min(1, rec.confidence)) * 100;
              const statusColor =
                rec.status === "approved"
                  ? "var(--sev-low)"
                  : rec.status === "rejected"
                    ? "var(--sev-critical)"
                    : "var(--color-console-outline)";

              return (
                <button
                  key={rec.rec_id}
                  type="button"
                  onClick={() => onSelectRec(rec.rec_id)}
                  className={`flex w-full cursor-pointer flex-col gap-2 border-0 border-b border-[var(--cmd-border)] px-4 py-3 text-left transition-colors md:grid md:h-[50px] md:grid-cols-[132px_minmax(0,1fr)_64px_140px_100px] md:items-center md:gap-x-3 md:py-0 ${
                    isSel
                      ? "bg-[var(--cmd-surface-selected)]"
                      : "bg-transparent hover:bg-[var(--cmd-surface-elevated)]"
                  }`}
                  style={
                    isSel ? { boxShadow: "inset 3px 0 0 var(--acc)" } : undefined
                  }
                >
                  <div className="flex items-center justify-between gap-2 md:contents">
                    <SeverityBadge level={sev} />
                    <span
                      className="font-console-data-tabular text-[11px] uppercase tracking-[0.08em] md:order-5"
                      style={{ color: statusColor }}
                    >
                      {rec.status}
                    </span>
                  </div>

                  <span className="min-w-0 md:order-2">
                    <span className="block truncate text-[14px] font-semibold text-console-on-surface">
                      {rec.title ?? rec.action}
                    </span>
                    <span className="block truncate font-console-data-tabular text-[11px] tracking-[0.08em] text-console-outline">
                      {rec.kind ?? "RECOMMENDATION"}
                    </span>
                  </span>

                  <div className="flex items-center justify-between gap-3 md:contents">
                    <span className="font-console-data-tabular text-[13px] text-console-on-surface-variant md:order-3">
                      {rec.agent_id}
                    </span>
                    <span className="flex min-w-[110px] items-center gap-2 md:order-4">
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--cmd-border)]">
                        <span
                          className="block h-full"
                          style={{ width: `${confPct}%`, background: "var(--acc)" }}
                        />
                      </span>
                      <b className="font-console-data-tabular text-[13px] text-console-on-surface">
                        {rec.confidence.toFixed(2)}
                      </b>
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
