"use client";

import type { CommandSummary } from "@/lib/types";

interface TileItem {
  label: string;
  value: number;
  sublabel: string;
  pct: number;
  barColor: string;
}

export default function ResourceSummaryTiles({
  summary,
}: {
  summary: CommandSummary;
}) {
  const bedsPct =
    summary.hospital_beds.total > 0
      ? (summary.hospital_beds.free / summary.hospital_beds.total) * 100
      : 0;
  const shelterPct =
    summary.shelter_spaces.total > 0
      ? (summary.shelter_spaces.free / summary.shelter_spaces.total) * 100
      : 0;
  const totalTeams = summary.response_teams.ready + summary.response_teams.dispatched;
  const teamPct = totalTeams > 0 ? (summary.response_teams.ready / totalTeams) * 100 : 0;
  const ambPct =
    summary.ambulances.total > 0
      ? (summary.ambulances.available / summary.ambulances.total) * 100
      : 0;

  const tiles: TileItem[] = [
    {
      label: "HOSPITAL BEDS",
      value: summary.hospital_beds.free,
      sublabel: `free of ${summary.hospital_beds.total}`,
      pct: bedsPct,
      barColor: bedsPct < 35 ? "var(--sev-high)" : "var(--sev-low)",
    },
    {
      label: "SHELTER SPACES",
      value: summary.shelter_spaces.free,
      sublabel: `free of ${summary.shelter_spaces.total}`,
      pct: shelterPct,
      barColor: "var(--sev-low)",
    },
    {
      label: "RESPONSE TEAMS",
      value: summary.response_teams.ready,
      sublabel: `ready, ${summary.response_teams.dispatched} out`,
      pct: teamPct,
      barColor: "var(--acc)",
    },
    {
      label: "AMBULANCES",
      value: summary.ambulances.available,
      sublabel: "available",
      pct: ambPct,
      barColor: "var(--sev-low)",
    },
  ];

  return (
    <div
      className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:flex lg:flex-wrap"
      aria-label="Resource summary"
    >
      {tiles.map((t) => (
        <div
          key={t.label}
          className="box-border h-[80px] rounded-[10px] border border-[var(--cmd-border)] bg-[color-mix(in_srgb,var(--cmd-surface)_92%,transparent)] px-3.5 py-3 shadow-sm backdrop-blur-md lg:w-[190px]"
        >
          <div className="font-console-data-tabular text-[11px] tracking-[0.12em] text-console-outline">
            {t.label}
          </div>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <b className="font-console-data-tabular text-[24px] leading-[30px] font-semibold text-console-on-surface">
              {t.value}
            </b>
            <span className="truncate text-[13px] text-console-on-surface-variant">
              {t.sublabel}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--cmd-border)]">
            <span
              className="block h-full transition-[width] duration-300"
              style={{
                width: `${Math.max(0, Math.min(100, t.pct))}%`,
                background: t.barColor,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
