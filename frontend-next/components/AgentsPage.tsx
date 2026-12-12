"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useOperationsData } from "@/lib/operations-context";
import { fetchAgentHealth, fetchMetrics } from "@/lib/api";
import { agentEntries, relativeAge } from "@/lib/incident-format";
import type { AgentHealth, MetricsSummary, Recommendation } from "@/lib/types";

// AI system status, "mission control" redesign (glass look). Left: AG-1..8
// with a status dot. Middle: the selected agent's latest output on the live
// incident (operations-context's incidentState), confidence, last run,
// failures and its recent outputs across incidents (the shared
// recommendations feed). Right: health counts and ingestion latency, overall
// and per route (GET /metrics, operator+). Everything the previous page
// showed stays: status, latest output, confidence, last run, failures and the
// ingestion latency line.

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const CAPS = "text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6f7ba3]";

const AGENT_NAMES: Record<string, string> = {
  "AG-1": "Disaster Assessment",
  "AG-2": "Damage Assessment",
  "AG-3": "Rescue Planning",
  "AG-4": "Medical Coordination",
  "AG-5": "Resource Allocation",
  "AG-6": "Route Optimization",
  "AG-7": "Citizen Assistance",
  "AG-8": "Situational Intelligence",
};
const ALL_AGENTS = Object.keys(AGENT_NAMES);

type Status = "active" | "rule-based" | "degraded" | "idle";
const STATUS: Record<Status, { label: string; color: string }> = {
  active: { label: "Active", color: "#22c55e" },
  "rule-based": { label: "Rule-based", color: "#facc15" },
  degraded: { label: "Degraded", color: "#f97316" },
  idle: { label: "Idle", color: "#7f8bb5" },
};
const DECISION_TONE: Record<string, string> = {
  pending: "#facc15",
  approved: "#4ade80",
  rejected: "#f87171",
  overridden: "#a9b4d6",
  expired: "#6f7ba3",
};
const RECENT_OUTPUTS = 6;

function statusOf(rec: Recommendation | undefined, h: AgentHealth | undefined): Status {
  // DEGRADED = ran on its rule-based fallback (e.g. no LLM key);
  // "degraded" is reserved for repeated real failures.
  const fallback = h?.status === "DEGRADED";
  if (h?.degraded_mode && !fallback) return "degraded";
  if (fallback) return "rule-based";
  return rec || h ? "active" : "idle";
}

function ageOf(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : relativeAge(t / 1000);
}

export default function AgentsPage() {
  const { token, user } = useAuth();
  const { incidentState, recommendations } = useOperationsData();
  const [metrics, setMetrics] = useState<MetricsSummary | null>(null);
  const [health, setHealth] = useState<Map<string, AgentHealth>>(new Map());
  const [selected, setSelected] = useState("AG-1");

  useEffect(() => {
    // Metrics are operator+; viewers still get per-agent health.
    if (user?.role !== "viewer") fetchMetrics(token).then(setMetrics).catch(console.error);
    fetchAgentHealth(token)
      .then((rows) => setHealth(new Map(rows.map((h) => [h.agent_id, h]))))
      .catch(console.error);
  }, [token, user?.role]);

  const outputs = new Map(agentEntries(incidentState));
  const statuses = new Map(ALL_AGENTS.map((id) => [id, statusOf(outputs.get(id), health.get(id))]));
  const counts = (Object.keys(STATUS) as Status[]).map((s) => ({
    status: s,
    n: ALL_AGENTS.filter((id) => statuses.get(id) === s).length,
  }));

  // Aggregate every /api/v1/ingestion/* route into one orchestration-intake figure.
  const ingestRoutes = Object.entries(metrics?.routes ?? {}).filter(([path]) =>
    path.startsWith("/api/v1/ingestion/")
  );
  const ingestCount = ingestRoutes.reduce((n, [, r]) => n + r.count, 0);
  const ingestLatency = ingestCount
    ? {
        count: ingestCount,
        avg_latency_ms: ingestRoutes.reduce((n, [, r]) => n + r.avg_latency_ms * r.count, 0) / ingestCount,
        p95_latency_ms: Math.max(...ingestRoutes.map(([, r]) => r.p95_latency_ms)),
      }
    : undefined;
  const maxAvg = Math.max(1, ...ingestRoutes.map(([, r]) => r.avg_latency_ms));

  const recent = useMemo(
    () =>
      recommendations
        .filter((r) => r.agent_id === selected)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(0, RECENT_OUTPUTS),
    [recommendations, selected]
  );

  const rec = outputs.get(selected);
  const h = health.get(selected);
  const st = STATUS[statuses.get(selected) ?? "idle"];
  const fallback = h?.status === "DEGRADED";
  const conf = rec ? Math.max(0, Math.min(1, rec.confidence)) : 0;

  return (
    <div className="h-full overflow-y-auto bg-[#070c1c] p-5 text-[#eef1ff]">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold">Agents</h1>
          <p className="text-xs text-[#a9b4d6]">AG-1 to AG-8 on the live incident: status, latest output and health</p>
        </div>
        {ingestLatency && (
          <span className="font-mono text-[11px] text-[#a9b4d6]">
            Ingestion latency: avg {ingestLatency.avg_latency_ms.toFixed(0)}ms · p95{" "}
            {ingestLatency.p95_latency_ms.toFixed(0)}ms ({ingestLatency.count} runs)
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)] 2xl:grid-cols-[280px_minmax(0,1fr)_320px]">
        {/* Agent list */}
        <nav className={`${GLASS} overflow-hidden`} aria-label="Agents">
          {ALL_AGENTS.map((id) => {
            const s = STATUS[statuses.get(id) ?? "idle"];
            const active = id === selected;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSelected(id)}
                aria-current={active}
                className={`flex w-full items-center gap-3 border-b border-[#8ea8ff]/8 px-4 py-3 text-left last:border-0 ${
                  active ? "bg-[#8ea8ff]/14" : "hover:bg-[#8ea8ff]/6"
                }`}
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                <span className="min-w-0 flex-1">
                  <span className="font-mono font-bold text-[#8ea8ff]">{id}</span>{" "}
                  <span className="text-xs">{AGENT_NAMES[id]}</span>
                </span>
                <span className="text-[10px]" style={{ color: s.color }}>
                  {s.label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Selected agent */}
        <section className={`${GLASS} flex flex-col gap-4 p-5`}>
          <div className="flex items-center gap-4">
            <span
              className="grid h-[72px] w-[72px] shrink-0 place-items-center rounded-full"
              style={{ background: `conic-gradient(#8ea8ff 0 ${conf * 360}deg, rgba(255,255,255,.08) 0)` }}
              aria-label={rec ? `confidence ${rec.confidence.toFixed(2)}` : "no output"}
            >
              <span className="grid h-[58px] w-[58px] place-items-center rounded-full bg-[#0c1328] font-mono text-sm font-bold">
                {rec ? rec.confidence.toFixed(2) : "—"}
              </span>
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-mono text-xl font-bold text-[#8ea8ff]">{selected}</div>
              <div className="text-sm">{AGENT_NAMES[selected]}</div>
              {h?.last_run && <div className="font-mono text-[11px] text-[#6f7ba3]">last run {h.last_run}</div>}
            </div>
            <span
              className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              style={{ color: st.color, background: `${st.color}26` }}
            >
              {st.label}
            </span>
          </div>

          <div>
            <div className={`${CAPS} mb-1.5`}>Latest output on the live incident</div>
            {rec ? (
              <>
                <p className="text-[15px] leading-relaxed">{rec.rationale}</p>
                <p className="mt-1 font-mono text-[11px] text-[#6f7ba3]">
                  confidence {rec.confidence.toFixed(2)}
                  {h?.last_run ? ` · last run ${h.last_run}` : ""}
                </p>
              </>
            ) : (
              <p className="text-sm text-[#6f7ba3]">No output for the current incident.</p>
            )}
          </div>

          {h?.last_error && !fallback && (
            <p className="rounded-xl bg-[#f97316]/10 px-3 py-2 font-mono text-[11px] text-[#fb923c]">
              {h.failure_count} failures · {h.last_error}
            </p>
          )}

          {h && (
            <dl className="grid grid-cols-3 gap-3">
              <Stat label="Runs" value={String(h.execution_count)} />
              <Stat label="Failures" value={String(h.failure_count)} />
              <Stat label="Avg run time" value={`${h.average_latency_ms.toFixed(0)}ms`} />
            </dl>
          )}

          <div className="rounded-xl border border-[#8ea8ff]/15 p-3">
            <div className={`${CAPS} mb-2`}>Recent outputs across incidents</div>
            {recent.length === 0 && <p className="text-xs text-[#6f7ba3]">No recent outputs from {selected}.</p>}
            {recent.map((r) => (
              <div
                key={r.rec_id}
                className="flex items-center gap-3 border-b border-[#8ea8ff]/8 py-2 text-xs last:border-0"
              >
                <span className="w-14 shrink-0 font-mono text-[#6f7ba3]">{ageOf(r.created_at)}</span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2">{r.action || r.rationale}</span>
                  <Link
                    href={`/incidents/${encodeURIComponent(r.incident_id)}`}
                    className="font-mono text-[10px] text-[#8ea8ff] hover:underline"
                  >
                    {r.incident_id}
                  </Link>
                </span>
                <span className="shrink-0 font-mono">{r.confidence.toFixed(2)}</span>
                <span
                  className="shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold capitalize"
                  style={{ color: DECISION_TONE[r.status] ?? "#a9b4d6" }}
                >
                  {r.status}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Health and latency */}
        <div className="flex flex-col gap-4 lg:col-span-2 lg:grid lg:grid-cols-2 2xl:col-span-1 2xl:flex">
          <section className={`${GLASS} p-4`}>
            <h2 className="mb-2 text-sm font-semibold">Health</h2>
            {counts.map((c) => (
              <div key={c.status} className="flex items-center gap-2 py-1.5 text-xs">
                <span className="h-2 w-2 rounded-full" style={{ background: STATUS[c.status].color }} />
                <span className="flex-1">{STATUS[c.status].label}</span>
                <span className="font-mono">{c.n}</span>
              </div>
            ))}
            {metrics?.recommendation_acceptance_rate != null && (
              <p className="mt-2 border-t border-[#8ea8ff]/10 pt-2 text-xs text-[#a9b4d6]">
                Recommendations approved: {(metrics.recommendation_acceptance_rate * 100).toFixed(0)}%
              </p>
            )}
          </section>

          {ingestLatency && (
            <section className={`${GLASS} p-4`}>
              <h2 className="text-sm font-semibold">Ingestion latency</h2>
              <p className="mb-3 font-mono text-[11px] text-[#a9b4d6]">
                avg {ingestLatency.avg_latency_ms.toFixed(0)}ms · p95 {ingestLatency.p95_latency_ms.toFixed(0)}ms (
                {ingestLatency.count} runs)
              </p>
              {ingestRoutes.map(([path, r]) => (
                <div key={path} className="mb-2">
                  <div className="flex text-[11px]">
                    <span className="flex-1 truncate font-mono text-[#a9b4d6]">
                      {path.replace("/api/v1", "")}
                    </span>
                    <span className="font-mono">{r.avg_latency_ms.toFixed(0)}ms</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/8">
                    <div
                      className="h-full rounded-full bg-[#8ea8ff]"
                      style={{ width: `${(r.avg_latency_ms / maxAvg) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-white/5 px-3 py-2">
      <dt className={CAPS}>{label}</dt>
      <dd className="font-mono text-sm">{value}</dd>
    </div>
  );
}
