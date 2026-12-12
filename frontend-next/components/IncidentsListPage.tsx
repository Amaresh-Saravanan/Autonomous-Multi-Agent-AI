"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { LayoutGrid, List, Map as MapIcon, Search } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useOperationsData } from "@/lib/operations-context";
import { fetchIncidents, fetchTimeline, updateIncidentStatus, type IncidentStatus } from "@/lib/api";
import { relativeAge } from "@/lib/incident-format";
import type { IncidentSummary, TimelineEvent } from "@/lib/types";
import { severityClass, type SeverityClass } from "./SeverityBadge";

// Incidents, "status board" redesign in the navy glass look. Keeps the old
// list (id, location, events, last activity, click to open) as the List view
// and adds a board grouped by status where an operator drags a card to change
// the incident's status (PATCH /incidents/{id}/status, audited server-side).

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.35)] backdrop-blur-xl";
const SEV_HEX: Record<SeverityClass, string> = { critical: "#ef4444", high: "#f97316", medium: "#eab308", low: "#22c55e" };
const SEV_LABEL: Record<SeverityClass, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
const CLOSED = new Set(["RESOLVED", "CLOSED"]);

// Board columns. Dropping a card on a column sets the column's `target`.
const COLUMNS: { key: string; title: string; statuses: string[]; target: IncidentStatus; color: string }[] = [
  { key: "assessing", title: "Assessing", statuses: ["DETECTED", "ASSESSING"], target: "ASSESSING", color: "#facc15" },
  { key: "active", title: "Active", statuses: ["ACTIVE", "CONTAINED"], target: "ACTIVE", color: "#ef4444" },
  { key: "closed", title: "Resolved or closed", statuses: ["RESOLVED", "CLOSED"], target: "RESOLVED", color: "#4ade80" },
];

type Tab = "all" | "open" | "closed";
type View = "board" | "list";

function placeOf(inc: IncidentSummary): string {
  return [inc.district, inc.state].filter(Boolean).join(", ") || "Unresolved location";
}

function columnOf(inc: IncidentSummary): string {
  const status = inc.status ?? "DETECTED";
  return COLUMNS.find((c) => c.statuses.includes(status))?.key ?? "assessing";
}

export default function IncidentsListPage() {
  const { token, user } = useAuth();
  const router = useRouter();
  const { recommendations } = useOperationsData();
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [tab, setTab] = useState<Tab>("all");
  const [view, setView] = useState<View>("board");
  const [query, setQuery] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canMove = user?.role === "operator" || user?.role === "admin";

  const refresh = useCallback(() => {
    fetchIncidents(token).then(setIncidents).catch(console.error);
  }, [token]);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 5000);
    return () => clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    const load = () => fetchTimeline(token, 6).then(setEvents).catch(console.error);
    load();
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, [token]);

  const decisions = useMemo(() => {
    const out: Record<string, { approved: number; pending: number }> = {};
    for (const r of recommendations) {
      const d = (out[r.incident_id] ??= { approved: 0, pending: 0 });
      if (r.status === "approved") d.approved += 1;
      if (r.status === "pending") d.pending += 1;
    }
    return out;
  }, [recommendations]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return incidents.filter((inc) => {
      const closed = CLOSED.has(inc.status ?? "");
      if (tab === "open" && closed) return false;
      if (tab === "closed" && !closed) return false;
      return !q || `${inc.incident_id} ${inc.district ?? ""} ${inc.state ?? ""}`.toLowerCase().includes(q);
    });
  }, [incidents, query, tab]);

  const openCount = incidents.filter((i) => !CLOSED.has(i.status ?? "")).length;
  const kpis = [
    { label: "Open incidents", value: openCount },
    {
      label: "Critical",
      value: incidents.filter((i) => !CLOSED.has(i.status ?? "") && i.severity != null && i.severity >= 0.85).length,
    },
    { label: "Awaiting approval", value: recommendations.filter((r) => r.status === "pending").length },
    { label: "Events in the last 6h", value: events.length },
  ];

  const moveTo = async (incidentId: string, target: IncidentStatus) => {
    const inc = incidents.find((i) => i.incident_id === incidentId);
    if (!inc || COLUMNS.find((c) => c.target === target)?.statuses.includes(inc.status ?? "")) return;
    const previous = incidents;
    setError(null);
    setIncidents((list) => list.map((i) => (i.incident_id === incidentId ? { ...i, status: target } : i)));
    try {
      const updated = await updateIncidentStatus(token, incidentId, target);
      setIncidents((list) => list.map((i) => (i.incident_id === incidentId ? updated : i)));
    } catch (e) {
      setIncidents(previous);
      const status = (e as { status?: number }).status;
      setError(
        status === 403
          ? "Only operators and admins can change an incident's status."
          : "The status change didn't save. Please try again."
      );
    }
  };

  const onDrop = (col: (typeof COLUMNS)[number]) => (e: DragEvent) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain") || dragId;
    setOverCol(null);
    setDragId(null);
    if (id) void moveTo(id, col.target);
  };

  const Card = ({ inc }: { inc: IncidentSummary }) => {
    const cls = inc.severity == null ? null : severityClass(inc.severity);
    const color = cls ? SEV_HEX[cls] : "#8c909f";
    const d = decisions[inc.incident_id] ?? { approved: 0, pending: 0 };
    return (
      <div
        draggable={canMove}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", inc.incident_id);
          setDragId(inc.incident_id);
        }}
        onDragEnd={() => setDragId(null)}
        className={`group rounded-xl border border-[#8ea8ff]/15 bg-white/[0.04] p-3 transition ${
          canMove ? "cursor-grab active:cursor-grabbing" : ""
        } ${dragId === inc.incident_id ? "opacity-40" : "hover:border-[#8ea8ff]/40"}`}
        style={{ borderLeft: `3px solid ${color}` }}
      >
        <Link href={`/incidents/${inc.incident_id}`} className="block">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{placeOf(inc)}</span>
            <span className="font-mono text-[12px] font-semibold" style={{ color }}>
              {inc.severity != null ? inc.severity.toFixed(2) : "—"}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-[#a9b4d6]">
            {cls ? <span style={{ color }}>{SEV_LABEL[cls]}</span> : "Severity unknown"} · {inc.count} event
            {inc.count === 1 ? "" : "s"} · {relativeAge(inc.last_ts)}
            {inc.status ? ` · ${inc.status.toLowerCase()}` : ""}
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full" style={{ width: `${Math.round((inc.severity ?? 0) * 100)}%`, background: color }} />
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px]">
            <span className="text-[#4ade80]">{d.approved} approved</span>
            <span className="text-[#facc15]">{d.pending} pending</span>
            <span className="ml-auto truncate font-mono text-[10px] text-[#6f7ba3]">{inc.incident_id}</span>
          </div>
        </Link>
      </div>
    );
  };

  return (
    <div className="h-full overflow-y-auto bg-[radial-gradient(ellipse_at_15%_0%,rgba(239,68,68,0.08),transparent_40%),radial-gradient(ellipse_at_90%_10%,rgba(142,168,255,0.12),transparent_50%),#070c1c] p-6 text-[#eef1ff]">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="text-[24px] font-bold tracking-tight">Incidents ({incidents.length})</h1>
          <p className="flex items-center gap-1.5 text-[12px] text-[#a9b4d6]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#4ade80]" /> Live, updates every 5 seconds
          </p>
        </div>
        <label className="flex h-9 w-64 items-center gap-2 rounded-xl border border-[#8ea8ff]/20 bg-white/5 px-3">
          <Search className="h-4 w-4 text-[#6f7ba3]" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search incidents or places"
            aria-label="Search incidents or places"
            className="w-full bg-transparent text-[13px] outline-none placeholder:text-[#6f7ba3]"
          />
        </label>
        <Link
          href="/map"
          className="flex h-9 items-center gap-1.5 rounded-xl bg-white/5 px-3 text-[13px] text-[#d6dcf5] hover:bg-white/10"
        >
          <MapIcon className="h-4 w-4" aria-hidden /> View on map
        </Link>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className={`px-4 py-3 ${GLASS}`}>
            <div className="font-mono text-[22px] font-bold">{k.value}</div>
            <div className="text-[11px] text-[#a9b4d6]">{k.label}</div>
          </div>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3 border-b border-[#8ea8ff]/15">
        {(
          [
            ["all", `All ${incidents.length}`],
            ["open", `Open ${openCount}`],
            ["closed", `Resolved or closed ${incidents.length - openCount}`],
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`-mb-px h-10 border-b-2 px-3 text-[13px] font-semibold ${
              tab === key ? "border-[#8ea8ff] text-[#8ea8ff]" : "border-transparent text-[#a9b4d6] hover:text-white"
            }`}
          >
            {label}
          </button>
        ))}
        <div className="ml-auto mb-2 flex rounded-xl bg-white/5 p-1" role="radiogroup" aria-label="View">
          {(
            [
              ["board", "Board", LayoutGrid],
              ["list", "List", List],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              role="radio"
              aria-checked={view === key}
              onClick={() => setView(key)}
              className={`flex h-7 items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold ${
                view === key ? "bg-[#8ea8ff] text-[#0b1640]" : "text-[#a9b4d6]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-xl border border-[#ef4444]/50 bg-[#ef4444]/10 px-4 py-2 text-[12px] text-[#fca5a5]">
          {error}
        </div>
      )}

      {view === "board" ? (
        <>
          <p className="mb-2 text-[11px] text-[#6f7ba3]">
            {canMove ? "Drag a card to another column to change its status." : "Viewers can't change an incident's status."}
          </p>
          <div className="grid gap-4 lg:grid-cols-3">
            {COLUMNS.filter((c) => tab === "all" || (tab === "closed") === (c.key === "closed")).map((col) => {
              const cards = shown.filter((i) => columnOf(i) === col.key);
              return (
                <section
                  key={col.key}
                  onDragOver={(e) => {
                    if (!canMove) return;
                    e.preventDefault();
                    setOverCol(col.key);
                  }}
                  onDragLeave={() => setOverCol((c) => (c === col.key ? null : c))}
                  onDrop={onDrop(col)}
                  className={`flex min-h-[320px] flex-col gap-2 p-3 ${GLASS} ${
                    overCol === col.key ? "ring-2 ring-[#8ea8ff]" : ""
                  }`}
                >
                  <div className="mb-1 flex items-center gap-2 px-1">
                    <span className="h-2 w-2 rounded-full" style={{ background: col.color }} />
                    <h2 className="flex-1 text-[13px] font-semibold">{col.title}</h2>
                    <span className="font-mono text-[11px] text-[#6f7ba3]">{cards.length}</span>
                  </div>
                  {cards.map((inc) => (
                    <Card key={inc.incident_id} inc={inc} />
                  ))}
                  {cards.length === 0 && (
                    <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[#8ea8ff]/25 p-6 text-center text-[12px] text-[#6f7ba3]">
                      {canMove ? "Nothing here. Drop a card to move it." : "Nothing here."}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </>
      ) : (
        <div className={`overflow-hidden ${GLASS}`}>
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-[#8ea8ff]/15 text-[10px] font-semibold tracking-[0.12em] text-[#6f7ba3] uppercase">
                <th className="px-4 py-2">Incident</th>
                <th className="px-4 py-2">Location</th>
                <th className="px-4 py-2">Severity</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Events</th>
                <th className="px-4 py-2">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((inc) => {
                const cls = inc.severity == null ? null : severityClass(inc.severity);
                return (
                  <tr
                    key={inc.incident_id}
                    onClick={() => router.push(`/incidents/${inc.incident_id}`)}
                    className="cursor-pointer border-b border-[#8ea8ff]/8 text-[13px] last:border-0 hover:bg-white/5"
                  >
                    <td className="px-4 py-2.5 font-mono text-[12px]">{inc.incident_id}</td>
                    <td className="px-4 py-2.5 text-[#d6dcf5]">{placeOf(inc)}</td>
                    <td className="px-4 py-2.5" style={{ color: cls ? SEV_HEX[cls] : "#8c909f" }}>
                      {cls ? `${SEV_LABEL[cls]} · ${inc.severity?.toFixed(2)}` : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-[#a9b4d6]">{inc.status?.toLowerCase() ?? "—"}</td>
                    <td className="px-4 py-2.5 font-mono">{inc.count}</td>
                    <td className="px-4 py-2.5 text-[#a9b4d6]">{relativeAge(inc.last_ts)}</td>
                  </tr>
                );
              })}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[12px] text-[#a9b4d6]">
                    {incidents.length === 0 ? "No incidents yet." : "No incidents match this search or tab."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
