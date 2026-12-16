"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Search } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { fetchAudit } from "@/lib/api";
import { relativeAge } from "@/lib/incident-format";
import type { AuditEntry } from "@/lib/types";

// Audit trail, "searchable log" redesign (glass look). Admin-only, as before.
// Search across actor, action and target; filter chips by kind of change;
// a table (newest first) and a detail panel showing what changed. Status and
// resource changes carry "from"/"to" in their metadata, which the panel shows
// as a highlighted before/after; every entry still shows its full Before and
// After JSON. Export CSV writes the rows currently shown. The time range is
// filtered by the backend (GET /api/v1/audit?since=...&limit=...); search
// and kind chips filter the loaded rows.

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const CAPS = "text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6f7ba3]";

type Kind = "decision" | "incident" | "resource" | "access" | "system";
const KINDS: { id: Kind | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "decision", label: "Decisions" },
  { id: "incident", label: "Incidents" },
  { id: "resource", label: "Resources" },
  { id: "access", label: "Access" },
  { id: "system", label: "System" },
];
const KIND_TONE: Record<Kind, string> = {
  decision: "#8ea8ff",
  incident: "#f97316",
  resource: "#5eead4",
  access: "#a855f7",
  system: "#7f8bb5",
};

type Range = "24h" | "7d" | "30d" | "all";
const RANGES: { id: Range; label: string; hours?: number }[] = [
  { id: "24h", label: "Last 24 hours", hours: 24 },
  { id: "7d", label: "Last 7 days", hours: 24 * 7 },
  { id: "30d", label: "Last 30 days", hours: 24 * 30 },
  { id: "all", label: "All time" },
];
const AUDIT_LIMIT = 5000;

function kindOf(e: AuditEntry): Kind {
  const a = e.action;
  if (a.startsWith("resource_") || a.startsWith("supply_")) return "resource";
  if (a.startsWith("access_") || a.startsWith("user_") || a.startsWith("channel_") || a === "password_changed" || a === "sessions_revoked")
    return "access";
  if (a.startsWith("citizen_")) return "incident";
  if (a.startsWith("incident_") || a.startsWith("alert_") || a === "conflict_detected") return "incident";
  if (a.startsWith("recommendation_") || e.actor.startsWith("agent:")) return "decision";
  return "system";
}

// "user:admin@eoc.gov" -> "admin@eoc.gov"; system/agent actors keep their id.
function actorLabel(actor: string): string {
  const i = actor.indexOf(":");
  return i === -1 ? actor : actor.slice(i + 1);
}

// The API's target is the recommendation or incident id; entries without one
// (resource, access, poller) name their target in the metadata.
function targetLabel(e: AuditEntry): string {
  if (e.target && e.target !== "—") return e.target;
  const m = e.after;
  if (typeof m.category === "string" && typeof m.resource_id === "string") return `${m.category} · ${m.resource_id}`;
  if (typeof m.email === "string") return m.email;
  if (typeof m.source === "string") return m.source;
  return "—";
}

function show(v: unknown): string {
  if (v === undefined || v === null || v === "") return "—";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

function timeOf(iso: string): { clock: string; age: string } {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return { clock: iso, age: "" };
  const d = new Date(t);
  return {
    clock: d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    age: relativeAge(t / 1000),
  };
}

// A cell starting with = + - @ (or tab/CR) would run as a formula in a
// spreadsheet (OWASP CSV injection), so it gets a leading quote.
function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function exportCsv(rows: AuditEntry[]) {
  const header = ["timestamp", "actor", "action", "target", "kind", "before", "after"];
  const lines = rows.map((e) =>
    [e.timestamp, e.actor, e.action, targetLabel(e), kindOf(e), JSON.stringify(e.before), JSON.stringify(e.after)]
      .map(csvCell)
      .join(","),
  );
  const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function AuditPage() {
  const { token, user } = useAuth();
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [selected, setSelected] = useState<AuditEntry | null>(null);
  const [range, setRange] = useState<Range>("7d");

  useEffect(() => {
    const hours = RANGES.find((r) => r.id === range)?.hours;
    const since = hours ? new Date(Date.now() - hours * 3_600_000).toISOString() : undefined;
    fetchAudit(token, { since, limit: AUDIT_LIMIT })
      .then((data) => setEntries([...data].reverse()))
      .catch(() => setForbidden(true));
  }, [token, range]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: entries?.length ?? 0 };
    for (const e of entries ?? []) c[kindOf(e)] = (c[kindOf(e)] ?? 0) + 1;
    return c;
  }, [entries]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (entries ?? []).filter(
      (e) =>
        (kind === "all" || kindOf(e) === kind) &&
        (!q || `${e.actor} ${e.action} ${targetLabel(e)}`.toLowerCase().includes(q)),
    );
  }, [entries, query, kind]);

  if (forbidden || user?.role !== "admin") {
    return (
      <div className="flex h-full items-center justify-center bg-[#070c1c]">
        <p className="text-sm text-[#a9b4d6]">Audit trail is admin-only.</p>
      </div>
    );
  }

  const sel = selected && shown.includes(selected) ? selected : (shown[0] ?? null);
  const selKind = sel ? kindOf(sel) : null;
  const hasChange = sel ? "from" in sel.after || "to" in sel.after : false;

  return (
    <div className="h-full overflow-y-auto bg-[#070c1c] bg-[radial-gradient(ellipse_at_10%_0%,rgba(168,85,247,0.07),transparent_40%),radial-gradient(ellipse_at_90%_10%,rgba(142,168,255,0.12),transparent_50%)] px-6 py-5 text-[#eef1ff]">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex-1">
          <h1 className="text-2xl font-bold">
            Audit Trail <span className="font-mono text-base text-[#6f7ba3]">({entries?.length ?? 0})</span>
          </h1>
          <p className="text-xs text-[#a9b4d6]">Every decision and change, who made it and what changed. Admins only.</p>
        </div>
        <button
          type="button"
          onClick={() => exportCsv(shown)}
          disabled={shown.length === 0}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#8ea8ff]/25 bg-[#8ea8ff]/10 px-3.5 text-xs font-medium hover:bg-[#8ea8ff]/20 disabled:opacity-40"
        >
          <Download size={14} /> Export CSV
        </button>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <label className="relative">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#7f8bb5]" />
          <span className="sr-only">Search audit entries</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search actor, action or target"
            className="h-9 w-72 rounded-xl border border-[#8ea8ff]/20 bg-white/5 pl-8 pr-3 text-[13px] text-[#eef1ff] outline-none placeholder:text-[#7f8bb5] focus:border-[#8ea8ff]/50"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-[#a9b4d6]">
          <span className="sr-only">Time range</span>
          <select
            value={range}
            onChange={(e) => setRange(e.target.value as Range)}
            className="h-9 rounded-xl border border-[#8ea8ff]/20 bg-[#0c1328] px-2.5 text-[13px] text-[#eef1ff] outline-none focus:border-[#8ea8ff]/50"
          >
            {RANGES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        {entries?.length === AUDIT_LIMIT && (
          <span className="text-[11px] text-[#facc15]">Showing the newest {AUDIT_LIMIT}. Pick a shorter range to see all.</span>
        )}
        <div role="radiogroup" aria-label="Filter by kind" className="flex flex-wrap gap-1.5">
          {KINDS.map((k) => {
            const on = kind === k.id;
            return (
              <button
                key={k.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setKind(k.id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${on ? "bg-[#8ea8ff] text-[#0b1640]" : "bg-white/5 text-[#a9b4d6] hover:bg-white/10"}`}
              >
                {k.label} <span className="font-mono">{counts[k.id] ?? 0}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[1fr_400px]">
        <section className={`${GLASS} overflow-hidden`}>
          <table className="w-full text-xs">
            <thead>
              <tr className={`${CAPS} border-b border-[#8ea8ff]/12 text-left`}>
                <th className="px-4 py-3 font-semibold">Timestamp</th>
                <th className="px-4 py-3 font-semibold">Actor</th>
                <th className="px-4 py-3 font-semibold">Action</th>
                <th className="px-4 py-3 font-semibold">Target</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e, i) => {
                const on = e === sel;
                const t = timeOf(e.timestamp);
                return (
                  <tr
                    key={`${e.timestamp}-${i}`}
                    onClick={() => setSelected(e)}
                    aria-selected={on}
                    className={`cursor-pointer border-b border-[#8ea8ff]/6 ${on ? "bg-[#8ea8ff]/12" : "hover:bg-white/5"}`}
                  >
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[#6f7ba3]" title={e.timestamp}>
                      {t.clock}
                    </td>
                    <td className="px-4 py-2.5">{actorLabel(e.actor)}</td>
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-1.5">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: KIND_TONE[kindOf(e)] }} />
                        <span className="font-mono">{e.action}</span>
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[#a9b4d6]">{targetLabel(e)}</td>
                  </tr>
                );
              })}
              {entries?.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-[#a9b4d6]">
                    No audit entries yet.
                  </td>
                </tr>
              )}
              {entries && entries.length > 0 && shown.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-[#a9b4d6]">
                    No entries match this search or filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section className={`${GLASS} flex flex-col gap-3 p-5 lg:sticky lg:top-0`}>
          {sel && selKind ? (
            <>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-white/5 px-2.5 py-0.5 text-[10px] font-semibold" style={{ color: KIND_TONE[selKind] }}>
                  {KINDS.find((k) => k.id === selKind)?.label}
                </span>
                <span className="flex-1 font-mono text-[11px] text-[#6f7ba3]">
                  {timeOf(sel.timestamp).clock} · {timeOf(sel.timestamp).age}
                </span>
              </div>
              <div className="font-mono text-[15px] font-semibold">{sel.action}</div>
              <div className="text-xs text-[#a9b4d6]">
                by <b className="text-[#eef1ff]">{sel.actor}</b> on <span className="font-mono">{targetLabel(sel)}</span>
              </div>
              {hasChange && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl bg-red-500/10 p-2.5">
                    <div className={`${CAPS} mb-1`}>Changed from</div>
                    <div className="break-words font-mono text-xs text-[#fca5a5]">{show(sel.after.from)}</div>
                  </div>
                  <div className="rounded-xl bg-green-500/10 p-2.5">
                    <div className={`${CAPS} mb-1`}>Changed to</div>
                    <div className="break-words font-mono text-xs text-[#86efac]">{show(sel.after.to)}</div>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className={`${CAPS} mb-1`}>Before</div>
                  <pre className="max-h-64 overflow-auto rounded-xl bg-black/25 p-2.5 font-mono text-[10px] text-[#a9b4d6]">
                    {JSON.stringify(sel.before, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className={`${CAPS} mb-1`}>After</div>
                  <pre className="max-h-64 overflow-auto rounded-xl bg-black/25 p-2.5 font-mono text-[10px] text-[#a9b4d6]">
                    {JSON.stringify(sel.after, null, 2)}
                  </pre>
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-[#a9b4d6]">{entries === null ? "Loading audit trail…" : "Select an entry to see what changed."}</p>
          )}
        </section>
      </div>
    </div>
  );
}
