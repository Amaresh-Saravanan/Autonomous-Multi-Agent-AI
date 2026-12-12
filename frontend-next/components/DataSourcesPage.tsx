"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { GeoJSONSource, Map as MaplibreMap } from "maplibre-gl";
import { Play, RefreshCw } from "lucide-react";
import {
  ApiError,
  POLL_SOURCES,
  fetchPollConfig,
  fetchPollHistory,
  fetchPollStatus,
  triggerPoll,
  type PollConfig,
  type PollResult,
  type PollRun,
  type PollSource,
  type PollStatusMap,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import MapView from "./MapView";

// Data sources, "table and detail" redesign (glass look). A table of the
// background pollers with their recent runs, a detail panel for the selected
// one (last run, ingested count, error, last poll result, Run now), a list of
// recent polls and a map of what each feed covers. New: Run all now, run
// history (GET /poll/history) and coverage (GET /poll/config). Everything is
// ADMIN-only on the backend, as before; status, history and coverage are kept
// in backend memory and reset when it restarts.

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const CAPS = "text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6f7ba3]";

const SOURCE_INFO: Record<PollSource, { label: string; feed: string; color: string }> = {
  open_meteo: { label: "Open-Meteo", feed: "Weather forecasts for configured points", color: "#3B82F6" },
  usgs: { label: "USGS", feed: "Earthquakes inside the configured bounding box", color: "#F97316" },
  gdacs: { label: "GDACS", feed: "Global disaster alerts (floods, cyclones, quakes)", color: "#A855F7" },
};

const REFRESH_MS = 30_000;
const SPARK_RUNS = 12;
const LOG_ROWS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; status: PollStatusMap }
  | { kind: "offline" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string };

function describeError(err: unknown): LoadState {
  if (err instanceof ApiError) {
    if (err.status === 0) return { kind: "offline" };
    if (err.status === 403) return { kind: "forbidden" };
    return { kind: "error", message: `Backend returned ${err.status}.` };
  }
  return { kind: "error", message: "Unexpected error while loading poll status." };
}

function errorText(err: unknown): string {
  const s = describeError(err);
  return s.kind === "offline"
    ? "Backend unreachable."
    : s.kind === "forbidden"
      ? "Admin role required."
      : s.kind === "error"
        ? s.message
        : "Poll failed.";
}

function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return "Never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleString();
}

function resultLine(r: PollResult): string {
  return `Fetched ${r.fetched} · ingested ${r.ingested} · duplicates ${r.skipped_duplicate}${
    r.error ? ` · error: ${r.error}` : ""
  }`;
}

export default function DataSourcesPage() {
  const { token, user } = useAuth();
  // All poll endpoints are ADMIN-only on the backend; skip the requests (and
  // the Run buttons) for everyone else rather than showing a 403.
  const isAdmin = user?.role === "admin";
  const [loaded, setState] = useState<LoadState>({ kind: "loading" });
  const state: LoadState = isAdmin ? loaded : { kind: "forbidden" };
  const [history, setHistory] = useState<PollRun[]>([]);
  const [config, setConfig] = useState<PollConfig | null>(null);
  const [selected, setSelected] = useState<PollSource>("open_meteo");
  const [running, setRunning] = useState<PollSource | null>(null);
  const [lastResult, setLastResult] = useState<{ source: PollSource; result?: PollResult; error?: string } | null>(
    null
  );
  const [loadedAt, setLoadedAt] = useState(0);
  const [now, setNow] = useState(0);
  const [map, setMap] = useState<MaplibreMap | null>(null);

  const load = useCallback(
    () =>
      Promise.all([
        fetchPollStatus(token).then(
          (status) => setState({ kind: "ready", status }),
          (err) => setState(describeError(err))
        ),
        // History is extra detail: a failure here leaves the table working.
        fetchPollHistory(token).then(setHistory, () => undefined),
      ]).then(() => setLoadedAt(Date.now())),
    [token]
  );

  useEffect(() => {
    if (!isAdmin) return;
    load();
    fetchPollConfig(token).then(setConfig, () => undefined);
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load, isAdmin, token]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  async function pollNow(source: PollSource) {
    setRunning(source);
    try {
      const result = await triggerPoll(token, source);
      setLastResult({ source, result });
    } catch (err) {
      setLastResult({ source, error: errorText(err) });
    } finally {
      setRunning(null);
    }
  }

  async function pollAll() {
    for (const source of POLL_SOURCES) {
      setSelected(source);
      await pollNow(source);
    }
    load();
  }

  async function pollOne(source: PollSource) {
    await pollNow(source);
    load();
  }

  const bySource = useMemo(() => {
    const out = {} as Record<PollSource, PollRun[]>;
    for (const s of POLL_SOURCES) out[s] = [];
    for (const r of history) out[r.source]?.push(r);
    return out;
  }, [history]);

  const totals = useMemo(() => {
    const since = (history[0] ? new Date(history[0].run_at).getTime() : 0) - DAY_MS;
    let ingested = 0;
    let duplicates = 0;
    for (const r of history) {
      if (new Date(r.run_at).getTime() < since) continue;
      ingested += r.ingested;
      duplicates += r.skipped_duplicate;
    }
    return { ingested, duplicates };
  }, [history]);

  // Coverage layers: Open-Meteo's points and the USGS search box.
  useEffect(() => {
    if (!map || !config) return;
    const { min_lon, min_lat, max_lon, max_lat } = config.bbox;
    const data: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { kind: "bbox" },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [min_lon, min_lat],
                [max_lon, min_lat],
                [max_lon, max_lat],
                [min_lon, max_lat],
                [min_lon, min_lat],
              ],
            ],
          },
        },
        ...config.points.map((p) => ({
          type: "Feature" as const,
          properties: { kind: "point", name: p.name },
          geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] },
        })),
      ],
    };
    const existing = map.getSource("poll-coverage") as GeoJSONSource | undefined;
    if (existing) existing.setData(data);
    else {
      map.addSource("poll-coverage", { type: "geojson", data });
      map.addLayer({
        id: "poll-coverage-box",
        type: "line",
        source: "poll-coverage",
        filter: ["==", ["get", "kind"], "bbox"],
        paint: { "line-color": SOURCE_INFO.usgs.color, "line-width": 2, "line-dasharray": [2, 2] },
      });
      map.addLayer({
        id: "poll-coverage-points",
        type: "circle",
        source: "poll-coverage",
        filter: ["==", ["get", "kind"], "point"],
        paint: {
          "circle-color": SOURCE_INFO.open_meteo.color,
          "circle-radius": 6,
          "circle-stroke-color": "#eef1ff",
          "circle-stroke-width": 1.5,
        },
      });
    }
    map.fitBounds(
      [
        [min_lon, min_lat],
        [max_lon, max_lat],
      ],
      { padding: 24, duration: 0 }
    );
  }, [map, config]);

  const nextIn = loadedAt && now ? Math.max(0, Math.ceil((loadedAt + REFRESH_MS - now) / 1000)) : null;
  const status = state.kind === "ready" ? state.status : null;
  const healthy = status ? POLL_SOURCES.filter((s) => status[s] && !status[s]?.last_error).length : 0;
  const sel = SOURCE_INFO[selected];
  const selEntry = status?.[selected];
  const selResult = lastResult?.source === selected ? lastResult : null;
  const selLatest = bySource[selected][0];

  return (
    <div className="h-full overflow-y-auto bg-[#070c1c] p-5 text-[#eef1ff]">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold">Data sources</h1>
          <p className="text-xs text-[#a9b4d6]">
            Background pollers that pull public hazard feeds into the ingestion pipeline. Status is kept in the
            backend&apos;s memory and resets when it restarts.
          </p>
        </div>
        {isAdmin && (
          <>
            {nextIn !== null && (
              <span className="font-mono text-[11px] text-[#6f7ba3]">Refreshes every 30s · next in {nextIn}s</span>
            )}
            <button
              type="button"
              onClick={load}
              className="flex items-center gap-1.5 rounded-xl border border-[#8ea8ff]/25 bg-[#8ea8ff]/10 px-3 py-2 text-xs hover:border-[#8ea8ff]/60"
            >
              <RefreshCw size={13} /> Refresh
            </button>
          </>
        )}
      </div>

      {state.kind === "loading" && <Notice>Loading poll status…</Notice>}
      {state.kind === "offline" && (
        <Notice tone="error">
          Backend offline. Could not reach the API, so poll status is unavailable. Check that backend-v2 is running
          and NEXT_PUBLIC_API_BASE points at it.
        </Notice>
      )}
      {state.kind === "forbidden" && (
        <Notice>Admin role required. Poll status and manual runs are restricted to administrators.</Notice>
      )}
      {state.kind === "error" && <Notice tone="error">{state.message}</Notice>}

      {status && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi value={String(POLL_SOURCES.length)} label="Sources" />
            <Kpi value={`${healthy} of ${POLL_SOURCES.length}`} label="Healthy" />
            <Kpi value={String(totals.ingested)} label="Ingested, last 24h of runs" />
            <Kpi value={String(totals.duplicates)} label="Duplicates skipped" />
          </div>

          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className="flex min-w-0 flex-col gap-4">
              <section className={`${GLASS} overflow-hidden`}>
                <div className="flex items-center border-b border-[#8ea8ff]/15 px-4 py-3">
                  <h2 className="flex-1 text-sm font-semibold">Pollers</h2>
                  <button
                    type="button"
                    disabled={running !== null}
                    onClick={pollAll}
                    className="rounded-xl border border-[#8ea8ff]/25 bg-[#8ea8ff]/10 px-3 py-1.5 text-xs hover:border-[#8ea8ff]/60 disabled:opacity-50"
                  >
                    {running ? `Running ${SOURCE_INFO[running].label}…` : "Run all now"}
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead>
                      <tr className={CAPS}>
                        <th className="px-4 py-2 font-semibold">Source</th>
                        <th className="px-2 py-2 font-semibold">Status</th>
                        <th className="px-2 py-2 font-semibold">Last run</th>
                        <th className="px-2 py-2 font-semibold">Ingested</th>
                        <th className="px-4 py-2 font-semibold">Last {SPARK_RUNS} runs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {POLL_SOURCES.map((source) => {
                        const info = SOURCE_INFO[source];
                        const entry = status[source];
                        const active = source === selected;
                        return (
                          <tr
                            key={source}
                            onClick={() => setSelected(source)}
                            aria-selected={active}
                            className={`cursor-pointer border-t border-[#8ea8ff]/10 ${
                              active ? "bg-[#8ea8ff]/12" : "hover:bg-[#8ea8ff]/5"
                            }`}
                          >
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => setSelected(source)}
                                className="text-left font-bold"
                                style={{ color: info.color }}
                              >
                                {info.label}
                              </button>
                              <div className="text-[11px] text-[#6f7ba3]">{info.feed}</div>
                            </td>
                            <td className="px-2 py-3">
                              <StatusPill entry={entry} />
                            </td>
                            <td className="px-2 py-3 font-mono text-xs">{ago(entry?.last_run, now)}</td>
                            <td className="px-2 py-3 font-mono text-xs">{entry ? entry.last_count : "—"}</td>
                            <td className="px-4 py-3">
                              <Spark runs={bySource[source]} color={info.color} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className={`${GLASS} p-4`}>
                <h2 className="mb-2 text-sm font-semibold">Recent polls</h2>
                {history.length === 0 && (
                  <p className="text-xs text-[#a9b4d6]">No polls since the backend last started.</p>
                )}
                {history.slice(0, LOG_ROWS).map((r) => (
                  <div
                    key={`${r.source}-${r.run_at}`}
                    className="flex items-center gap-3 border-b border-[#8ea8ff]/8 py-2 text-xs last:border-0"
                  >
                    <span className="w-16 shrink-0 font-mono text-[#6f7ba3]">
                      {new Date(r.run_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: r.error ? "#ef4444" : "#22c55e" }}
                    />
                    <span className="w-24 shrink-0 font-semibold">{SOURCE_INFO[r.source]?.label ?? r.source}</span>
                    <span className="min-w-0 truncate font-mono text-[#a9b4d6]">{resultLine(r)}</span>
                  </div>
                ))}
              </section>
            </div>

            <div className="flex flex-col gap-4">
              <section className={`${GLASS} flex flex-col gap-3 p-4`}>
                <div className="flex items-center gap-2">
                  <span className="flex-1 text-lg font-bold" style={{ color: sel.color }}>
                    {sel.label}
                  </span>
                  <StatusPill entry={selEntry} />
                </div>
                <p className="text-xs text-[#a9b4d6]">{sel.feed}</p>
                <dl className="grid grid-cols-2 gap-3">
                  <div>
                    <dt className={CAPS}>Last run</dt>
                    <dd className="font-mono text-sm">
                      {selEntry?.last_run ? new Date(selEntry.last_run).toLocaleString() : "Never"}
                    </dd>
                  </div>
                  <div>
                    <dt className={CAPS}>Ingested</dt>
                    <dd className="font-mono text-sm">{selEntry ? selEntry.last_count : "—"}</dd>
                  </div>
                </dl>
                {selEntry?.last_error && (
                  <p className="break-words rounded-xl bg-[#ef4444]/10 px-3 py-2 font-mono text-[11px] text-[#f87171]">
                    {selEntry.last_error}
                  </p>
                )}
                {(selResult?.result || selLatest) && (
                  <div>
                    <div className={CAPS}>Last poll result</div>
                    <p className="font-mono text-xs text-[#a9b4d6]">
                      {resultLine(selResult?.result ?? selLatest)}
                    </p>
                  </div>
                )}
                {selResult?.error && <p className="font-mono text-[11px] text-[#f87171]">{selResult.error}</p>}
                <button
                  type="button"
                  disabled={running !== null}
                  onClick={() => pollOne(selected)}
                  className="flex items-center justify-center gap-2 rounded-xl bg-[#8ea8ff] px-4 py-2 text-sm font-semibold text-[#0b1640] hover:bg-[#a9bcff] disabled:opacity-50"
                >
                  <Play size={14} /> {running === selected ? "Running…" : "Run now"}
                </button>
              </section>

              <section className={`${GLASS} p-4`}>
                <h2 className="mb-2 text-sm font-semibold">Coverage</h2>
                <div className="relative h-56 overflow-hidden rounded-xl">
                  <MapView
                    resources={null}
                    recommendations={[]}
                    severityGeojson={null}
                    layersVisible={{ severity: false, routes: false, resources: false }}
                    onReady={setMap}
                  />
                </div>
                <p className="mt-2 text-[11px] text-[#6f7ba3]">
                  Blue: Open-Meteo forecast points. Orange: USGS earthquake search area
                  {config ? `, magnitude ${config.min_magnitude} and up` : ""}. GDACS covers the whole world.
                </p>
                {config && (
                  <p className="mt-1 text-[11px] text-[#a9b4d6]">
                    {config.enabled
                      ? `Background polling is on, every ${Math.round(config.interval_seconds / 60)} min.`
                      : "Background polling is off; sources run only when you press Run."}
                  </p>
                )}
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Kpi({ value, label }: { value: string; label: string }) {
  return (
    <div className={`${GLASS} px-4 py-3`}>
      <div className="font-mono text-xl font-bold">{value}</div>
      <div className="text-[11px] text-[#a9b4d6]">{label}</div>
    </div>
  );
}

function Spark({ runs, color }: { runs: PollRun[]; color: string }) {
  const recent = runs.slice(0, SPARK_RUNS).reverse();
  if (recent.length === 0) return <span className="text-[11px] text-[#6f7ba3]">No runs yet</span>;
  const max = Math.max(1, ...recent.map((r) => r.ingested));
  return (
    <div className="flex h-6 w-32 items-end gap-0.5" aria-label={`${recent.length} recent runs`}>
      {recent.map((r) => (
        <i
          key={r.run_at}
          title={resultLine(r)}
          className="flex-1 rounded-sm"
          style={{
            height: `${Math.max(12, (r.ingested / max) * 100)}%`,
            background: r.error ? "#ef4444" : color,
            opacity: 0.85,
          }}
        />
      ))}
    </div>
  );
}

function StatusPill({ entry }: { entry: PollStatusMap[PollSource] }) {
  const [label, color] = !entry ? ["Not run", "#7f8bb5"] : entry.last_error ? ["Error", "#ef4444"] : ["OK", "#22c55e"];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold"
      style={{ color, background: `${color}24` }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

function Notice({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "error" }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`${GLASS} p-4 text-xs ${tone === "error" ? "border-[#ef4444]/40" : "text-[#a9b4d6]"}`}
    >
      {children}
    </div>
  );
}
