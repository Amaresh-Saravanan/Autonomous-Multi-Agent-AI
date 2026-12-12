"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Map as MaplibreMap } from "maplibre-gl";
import { ArrowLeft, Check, Flag, MapPin, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useOperationsData } from "@/lib/operations-context";
import {
  ApiError,
  decideRecommendation,
  fetchCitizenReports,
  fetchForecast,
  fetchIncidentState,
  fetchIncidents,
  fetchSeverityGeojson,
  fetchTimeline,
  updateIncidentStatus,
  type IncidentStatus,
} from "@/lib/api";
import { agentEntries, relativeAge } from "@/lib/incident-format";
import type {
  CitizenReport,
  IncidentForecast,
  IncidentState,
  IncidentSummary,
  Recommendation,
  TimelineEvent,
} from "@/lib/types";
import { severityClass, type SeverityClass } from "./SeverityBadge";
import MapView from "./MapView";

// Incident command room, "briefing" redesign (glass look). Hero with the
// severity ring and a status stepper, then two columns: AG-8 summary,
// forecast chart and agent cards on the left; conflicts, a map of this one
// incident, citizen reports and a timeline on the right. Everything the
// previous page showed stays: AG-8 summary, heuristic forecast with its
// disclaimer, conflicts, every agent output and citizen reports.
// /incidents/[id] is its own route, so this map is the only MapLibre
// context on screen (the old page avoided a second one next to /map's).

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const CAPS = "text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6f7ba3]";
const SEV_HEX: Record<SeverityClass, string> = { critical: "#ef4444", high: "#f97316", medium: "#eab308", low: "#22c55e" };
const SEV_LABEL: Record<SeverityClass, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
const STEPS: { status: IncidentStatus; label: string; covers: string[] }[] = [
  { status: "DETECTED", label: "Detected", covers: ["DETECTED"] },
  { status: "ASSESSING", label: "Assessing", covers: ["ASSESSING"] },
  { status: "ACTIVE", label: "Active", covers: ["ACTIVE"] },
  { status: "CONTAINED", label: "Contained", covers: ["CONTAINED"] },
  { status: "RESOLVED", label: "Resolved", covers: ["RESOLVED", "CLOSED"] },
];
const LAYERS = { severity: true, routes: true, resources: true };

type TimelineRow = { at: number; label: string; detail: string; tone: string };

function placeOf(inc: IncidentSummary | undefined): string {
  if (!inc) return "Location not resolved yet";
  return [inc.district, inc.state].filter(Boolean).join(", ") || "Location not resolved yet";
}

function shortAge(ms: number): string {
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  return `${h}h ${mins % 60}m`;
}

export default function IncidentDetailPage({ incidentId }: { incidentId: string }) {
  const { token, user } = useAuth();
  const { resources, recommendations, ingestRecommendations } = useOperationsData();
  const [summary, setSummary] = useState<IncidentSummary | undefined>();
  const [state, setState] = useState<IncidentState | null>(null);
  const [reports, setReports] = useState<CitizenReport[]>([]);
  const [forecast, setForecast] = useState<IncidentForecast | null>(null);
  const [severity, setSeverity] = useState<GeoJSON.FeatureCollection | null>(null);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [map, setMap] = useState<MaplibreMap | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canAct = user?.role === "operator" || user?.role === "admin";

  useEffect(() => {
    fetchForecast(token, incidentId).then(setForecast).catch(console.error);
    fetchIncidentState(token, incidentId).then(setState).catch(console.error);
    fetchCitizenReports(token, incidentId).then(setReports).catch(console.error);
    fetchSeverityGeojson(token, incidentId).then(setSeverity).catch(console.error);
    fetchIncidents(token)
      .then((all) => setSummary(all.find((i) => i.incident_id === incidentId)))
      .catch(console.error);
    fetchTimeline(token, 48)
      .then((all) => setEvents(all.filter((e) => e.incident_id === incidentId)))
      .catch(console.error);
  }, [token, incidentId]);

  // The blackboard keeps each agent's output as it was posted; the live
  // decision status comes from the shared recommendations list.
  const agents = useMemo(() => {
    const live = new Map<string, Recommendation["status"]>();
    for (const r of recommendations) live.set(r.rec_id, r.status);
    return agentEntries(state).map(
      ([id, rec]) => [id, { ...rec, status: live.get(rec.rec_id) ?? rec.status }] as [string, Recommendation]
    );
  }, [state, recommendations]);
  const agentRecs = useMemo(() => agents.map(([, r]) => r), [agents]);
  const situationSummary = agents.find(([id]) => id === "AG-8")?.[1];
  const conflicts = state?.conflicts ?? [];
  const sev = summary?.severity;
  const sevCls = sev == null ? null : severityClass(sev);
  const sevColor = sevCls ? SEV_HEX[sevCls] : "#8c909f";
  const stepIndex = Math.max(
    0,
    STEPS.findIndex((s) => s.covers.includes(summary?.status ?? "DETECTED"))
  );

  const decide = useCallback(
    async (rec: Recommendation, action: "approve" | "reject") => {
      setBusy(rec.rec_id);
      setError(null);
      try {
        ingestRecommendations([await decideRecommendation(token, rec.rec_id, action)]);
      } catch (e) {
        setError(`Couldn't ${action} ${rec.agent_id}'s advice (${(e as Error).message}).`);
      } finally {
        setBusy(null);
      }
    },
    [token, ingestRecommendations]
  );

  const setStatus = useCallback(
    async (status: IncidentStatus) => {
      if (!summary || summary.status === status) return;
      const before = summary;
      setSummary({ ...summary, status });
      setBusy("status");
      setError(null);
      try {
        await updateIncidentStatus(token, incidentId, status);
      } catch (e) {
        setSummary(before);
        const code = e instanceof ApiError ? e.status : undefined;
        setError(code === 403 ? "Only operators and admins can change the status." : "Couldn't change the status.");
      } finally {
        setBusy(null);
      }
    },
    [summary, token, incidentId]
  );

  // Centre the map on this incident once both are known.
  const lat = summary?.lat;
  const lon = summary?.lon;
  useEffect(() => {
    if (map && lat != null && lon != null) map.flyTo({ center: [lon, lat], zoom: 12 });
  }, [map, lat, lon]);

  const timeline: TimelineRow[] = useMemo(() => {
    const rows: TimelineRow[] = [];
    for (const e of events) {
      rows.push({
        at: Date.parse(e.received_at),
        label: e.source_type.replace(/_/g, " "),
        detail: e.weather?.alert ?? "Event received",
        tone: "#8ea8ff",
      });
    }
    for (const [id, r] of agents) {
      rows.push({ at: Date.parse(r.created_at), label: `${id} · ${r.action}`, detail: r.status, tone: "#5eead4" });
    }
    for (const r of reports) {
      rows.push({
        at: Date.parse(r.timestamp),
        label: "Citizen report",
        detail: r.flagged_for_review ? "Flagged for review" : r.reporter_id,
        tone: r.flagged_for_review ? "#ef4444" : "#facc15",
      });
    }
    return rows.filter((r) => !Number.isNaN(r.at)).sort((a, b) => b.at - a.at).slice(0, 12);
  }, [events, agents, reports]);

  const maxForecast =
    forecast?.status === "ok" ? Math.max(...forecast.horizons.map((h) => h.predicted_value), 1) : 1;

  return (
    <div className="h-full overflow-y-auto bg-[radial-gradient(ellipse_at_10%_0%,rgba(142,168,255,0.10),transparent_40%),#070c1c] p-6 text-[#eef1ff]">
      {/* Hero */}
      <section className={`${GLASS} mb-4 flex flex-wrap items-center gap-5 px-5 py-4`}>
        <span
          className="flex h-16 w-16 flex-none items-center justify-center rounded-full"
          style={{ background: `conic-gradient(${sevColor} 0 ${Math.round((sev ?? 0) * 360)}deg, rgba(255,255,255,0.08) 0)` }}
        >
          <span className="flex h-[52px] w-[52px] items-center justify-center rounded-full bg-[#0c1328] font-mono text-[13px] font-bold">
            {sev == null ? "–" : sev.toFixed(2)}
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <Link href="/incidents" className="mb-1 inline-flex items-center gap-1 text-[11px] text-[#a9b4d6] hover:text-[#eef1ff]">
            <ArrowLeft size={12} /> All incidents
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-bold">{placeOf(summary)}</h1>
            {sevCls && (
              <span
                className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                style={{ color: sevColor, background: `${sevColor}22` }}
              >
                {SEV_LABEL[sevCls]}
              </span>
            )}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#6f7ba3]">
            {incidentId}
            {summary && ` · ${summary.count} events · last activity ${relativeAge(summary.last_ts)}`}
          </div>
        </div>
        <Link
          href="/map"
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#8ea8ff]/30 bg-white/5 px-3 py-2 text-[12px] font-semibold hover:bg-white/10"
        >
          <MapPin size={14} /> View on map
        </Link>
        {/* NEW: status stepper; operators and admins can click a step */}
        <ol className="flex w-full flex-wrap items-center gap-1" aria-label="Incident status">
          {STEPS.map((s, i) => {
            const done = i < stepIndex;
            const here = i === stepIndex;
            return (
              <li key={s.status} className="flex flex-1 items-center gap-1">
                <button
                  type="button"
                  disabled={!canAct || !summary || busy === "status"}
                  onClick={() => setStatus(s.status)}
                  aria-current={here ? "step" : undefined}
                  className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                    here
                      ? "bg-[#8ea8ff] text-[#0b1640]"
                      : done
                        ? "bg-[#8ea8ff]/20 text-[#eef1ff]"
                        : "bg-white/5 text-[#6f7ba3]"
                  } ${canAct ? "hover:ring-1 hover:ring-[#8ea8ff]/60" : "cursor-default"}`}
                >
                  {s.label}
                </button>
                {i < STEPS.length - 1 && <span className="h-px w-3 bg-[#8ea8ff]/30" />}
              </li>
            );
          })}
        </ol>
      </section>

      {error && (
        <div role="alert" className="mb-4 rounded-xl border border-[#ef4444]/50 bg-[#ef4444]/10 px-4 py-2 text-[12px] text-[#fca5a5]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.4fr_1fr]">
        {/* Left column */}
        <div className="flex flex-col gap-4">
          {situationSummary && (
            <section className={`${GLASS} border-t-[3px] border-t-[#8ea8ff] p-5`}>
              <h2 className={`${CAPS} mb-2`}>Situation summary · AG-8</h2>
              <p className="text-[14px] leading-6 text-[#d6dcf5]">{situationSummary.rationale}</p>
            </section>
          )}

          {forecast && (
            <section className={`${GLASS} p-5`}>
              <h2 className={`${CAPS} mb-3`}>Predicted impact (heuristic)</h2>
              {forecast.status === "ok" ? (
                <>
                  <p className="mb-4 text-[12px] text-[#a9b4d6]">
                    Water level {forecast.trend} ({forecast.slope_per_hour! >= 0 ? "+" : ""}
                    {forecast.slope_per_hour}/h), currently {forecast.current_value}
                    {forecast.unit}. Confidence: {forecast.confidence} (fit R² {forecast.fit_r2}, {forecast.n_points}{" "}
                    readings).
                  </p>
                  {/* NEW: bar chart of the +1h/+3h/+6h values */}
                  <div className="flex h-36 items-end gap-4">
                    {forecast.horizons.map((h) => {
                      const c = SEV_HEX[severityClass(h.predicted_severity)];
                      return (
                        <div key={h.hours} className="flex flex-1 flex-col items-center gap-1">
                          <span className="font-mono text-[12px] font-semibold">
                            {h.predicted_value}
                            {forecast.unit}
                          </span>
                          <span
                            className="w-full rounded-t-lg"
                            style={{ height: `${Math.max(6, (h.predicted_value / maxForecast) * 96)}px`, background: c }}
                          />
                          <span className="text-[11px] text-[#6f7ba3]">
                            +{h.hours}h · sev {h.predicted_severity.toFixed(2)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <p className="mt-3 text-[11px] text-[#6f7ba3]">{forecast.disclaimer}</p>
                </>
              ) : (
                <p className="text-[13px] text-[#a9b4d6]">No forecast yet: {forecast.reason}</p>
              )}
            </section>
          )}

          <section>
            <h2 className={`${CAPS} mb-2`}>Agent outputs</h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {agents.map(([agentId, rec]) => (
                <div key={agentId} className={`${GLASS} p-4`}>
                  <div className="flex items-center gap-2">
                    <span className="flex-1 font-mono text-[13px] font-semibold">
                      {agentId} · {rec.action}
                    </span>
                    <span className="text-[11px] text-[#a9b4d6]">{rec.status}</span>
                  </div>
                  <p className="mt-1.5 text-[12px] leading-5 text-[#a9b4d6]">{rec.rationale}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <span className="h-1.5 flex-1 overflow-hidden rounded bg-white/10">
                      <i className="block h-full bg-[#8ea8ff]" style={{ width: `${Math.round(rec.confidence * 100)}%` }} />
                    </span>
                    <span className="font-mono text-[10px] text-[#6f7ba3]">confidence {rec.confidence.toFixed(2)}</span>
                  </div>
                  {/* NEW: decide here instead of switching to Recommendations */}
                  {rec.status === "pending" && canAct && rec.rec_id && (
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        disabled={busy === rec.rec_id}
                        onClick={() => decide(rec, "approve")}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#8ea8ff] py-1.5 text-[12px] font-semibold text-[#0b1640] disabled:opacity-50"
                      >
                        <Check size={13} /> Approve
                      </button>
                      <button
                        type="button"
                        disabled={busy === rec.rec_id}
                        onClick={() => decide(rec, "reject")}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[#8ea8ff]/30 bg-white/5 py-1.5 text-[12px] font-semibold disabled:opacity-50"
                      >
                        <X size={13} /> Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {agents.length === 0 && <p className="text-[13px] text-[#a9b4d6]">No agent output yet for this incident.</p>}
            </div>
          </section>
        </div>

        {/* Right column */}
        <div className="flex flex-col gap-4">
          {conflicts.length > 0 && (
            <section className="rounded-2xl border border-[#ef4444]/60 bg-[#ef4444]/10 p-4">
              <h2 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-[#ef4444]">
                ⚠ {conflicts.length} conflict{conflicts.length > 1 ? "s" : ""}
              </h2>
              {conflicts.map((c, i) => (
                <div key={i} className="mb-2 last:mb-0">
                  <p className="text-[12px] text-[#fecaca]">{c.rationale}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#fca5a5]/80">
                    {c.agents.join(" vs ")} · target {c.target}
                  </p>
                </div>
              ))}
            </section>
          )}

          {/* NEW: map of this incident */}
          <section className={`${GLASS} relative h-72 overflow-hidden p-0`}>
            <MapView
              resources={resources}
              recommendations={agentRecs}
              severityGeojson={severity}
              layersVisible={LAYERS}
              incidents={summary ? [summary] : []}
              selectedIncidentId={incidentId}
              onReady={setMap}
            />
          </section>

          <section className={`${GLASS} p-4`}>
            <h2 className={`${CAPS} mb-2`}>Citizen reports ({reports.length})</h2>
            <div className="flex flex-col gap-2">
              {reports.map((r) => (
                <div key={r.event_id} className="rounded-xl border border-[#8ea8ff]/10 bg-white/[0.03] px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="flex-1 font-mono text-[11px] text-[#a9b4d6]">{r.reporter_id}</span>
                    {r.flagged_for_review && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#ef4444]/15 px-2 py-0.5 text-[10px] font-bold text-[#ef4444]">
                        <Flag size={10} /> Flagged
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[12px] text-[#d6dcf5]">{r.message}</p>
                </div>
              ))}
              {reports.length === 0 && <p className="text-[12px] text-[#a9b4d6]">No citizen reports for this incident.</p>}
            </div>
          </section>

          {/* NEW: timeline of events, agent output and reports */}
          <section className={`${GLASS} p-4`}>
            <h2 className={`${CAPS} mb-2`}>Timeline</h2>
            <ol className="flex flex-col">
              {timeline.map((t, i) => (
                <li key={i} className="flex gap-3 border-b border-[#8ea8ff]/[0.07] py-1.5 text-[12px] last:border-0">
                  <span className="w-12 flex-none font-mono text-[10px] text-[#6f7ba3]">{shortAge(t.at)}</span>
                  <i className="mt-1.5 h-2 w-2 flex-none rounded-full" style={{ background: t.tone }} />
                  <span className="flex-1">
                    <span className="font-semibold">{t.label}</span>
                    <span className="text-[#a9b4d6]"> · {t.detail}</span>
                  </span>
                </li>
              ))}
              {timeline.length === 0 && (
                <li className="text-[12px] text-[#a9b4d6]">Nothing has happened on this incident yet.</li>
              )}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}
