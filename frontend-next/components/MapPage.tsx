"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GeoJSONSource, Map as MaplibreMap, MapMouseEvent } from "maplibre-gl";
import { Camera, CloudRain, Crosshair, Pause, Play, Ruler, Search, Wind, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useOperationsData } from "@/lib/operations-context";
import {
  fetchAgentHealth,
  fetchIncidents,
  fetchIncidentState,
  fetchSeverityGeojson,
  fetchTimeline,
} from "@/lib/api";
import { agentEntries, relativeAge } from "@/lib/incident-format";
import type {
  AgentHealth,
  IncidentState,
  IncidentSummary,
  ResourceCategory,
  ResourceItem,
  TimelineEvent,
} from "@/lib/types";
import { severityClass, type SeverityClass } from "./SeverityBadge";
import MapView from "./MapView";
import type { LayersVisible } from "./LayersToggle";

// Operational map, "glass" redesign. Full-screen MapLibre canvas with
// floating panels: a top bar (search, severity filter, live counts), a left
// column (incident list, layer switches, latest weather), a right sheet for
// the selected incident and a bottom dock (measure, snapshot, 6h replay).
// Everything the previous map did stays: layers, the incident list with 5s
// polling, selection with blackboard state, conflicts and agent output.

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const CAPS = "text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6f7ba3]";
const SEV_HEX: Record<SeverityClass, string> = { critical: "#ef4444", high: "#f97316", medium: "#eab308", low: "#22c55e" };
const SEV_LABEL: Record<SeverityClass, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
const CLOSED = new Set(["RESOLVED", "CLOSED"]);
const REPLAY_HOURS = 6;
type SevFilter = "all" | SeverityClass;

function placeOf(inc: IncidentSummary): string {
  return [inc.district, inc.state].filter(Boolean).join(", ") || "Unresolved location";
}

function kmBetween(a: [number, number], b: [number, number]): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function SeverityRing({ sev, label }: { sev?: number; label: string | number }) {
  const color = sev == null ? "#8c909f" : SEV_HEX[severityClass(sev)];
  const deg = Math.round((sev ?? 0) * 360);
  return (
    <span
      className="flex h-10 w-10 flex-none items-center justify-center rounded-full"
      style={{ background: `conic-gradient(${color} 0 ${deg}deg, rgba(255,255,255,0.08) 0)` }}
    >
      <span className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-[#0c1328] font-mono text-[11px] font-semibold">
        {label}
      </span>
    </span>
  );
}

function Switch({ on, onChange, label, count }: { on: boolean; onChange: () => void; label: string; count?: number }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onChange}
      className="flex w-full items-center gap-3 rounded-lg px-1 py-1.5 text-left text-[13px] text-[#d6dcf5] hover:bg-white/5"
    >
      <span className={`relative h-5 w-9 flex-none rounded-full transition-colors ${on ? "bg-[#8ea8ff]" : "bg-white/15"}`}>
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-[#0b1640] transition-all ${on ? "left-[18px]" : "left-0.5"}`}
        />
      </span>
      <span className="flex-1">{label}</span>
      {count != null && <span className="font-mono text-[11px] text-[#6f7ba3]">{count}</span>}
    </button>
  );
}

export default function MapPage() {
  const { token } = useAuth();
  const { resources, recommendations, severityGeojson: activeSeverityGeojson } = useOperationsData();
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [health, setHealth] = useState<AgentHealth[]>([]);
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedState, setSelectedState] = useState<IncidentState | null>(null);
  const [selectedSeverity, setSelectedSeverity] = useState<GeoJSON.FeatureCollection | null>(null);
  const [layersVisible, setLayersVisible] = useState<LayersVisible>({ severity: true, routes: true, resources: true });
  const [query, setQuery] = useState("");
  const [sevFilter, setSevFilter] = useState<SevFilter>("all");

  // Map tools
  const mapRef = useRef<MaplibreMap | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const [measurePts, setMeasurePts] = useState<[number, number][]>([]);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [replayAt, setReplayAt] = useState(100); // percent of the window; 100 = now
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const refreshIncidents = useCallback(() => {
    fetchIncidents(token).then(setIncidents).catch(console.error);
  }, [token]);

  useEffect(() => {
    refreshIncidents();
    const id = setInterval(refreshIncidents, 5000);
    return () => clearInterval(id);
  }, [refreshIncidents]);

  useEffect(() => {
    const load = () => {
      setNow(Date.now());
      fetchAgentHealth(token).then(setHealth).catch(console.error);
      fetchTimeline(token, REPLAY_HOURS).then(setTimeline).catch(console.error);
    };
    load();
    const id = setInterval(load, 30000);
    return () => clearInterval(id);
  }, [token]);

  const selectIncident = useCallback(
    (incidentId: string) => {
      setSelectedId(incidentId);
      setSelectedState(null);
      fetchIncidentState(token, incidentId).then(setSelectedState).catch(console.error);
      fetchSeverityGeojson(token, incidentId).then(setSelectedSeverity).catch(console.error);
    },
    [token]
  );

  // ---- derived data ----------------------------------------------------
  const visibleIncidents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return incidents.filter((inc) => {
      if (sevFilter !== "all" && (inc.severity == null || severityClass(inc.severity) !== sevFilter)) return false;
      if (!q) return true;
      return `${inc.incident_id} ${inc.district ?? ""} ${inc.state ?? ""}`.toLowerCase().includes(q);
    });
  }, [incidents, query, sevFilter]);

  const selected = incidents.find((i) => i.incident_id === selectedId) ?? null;
  const agents = agentEntries(selectedState);

  const kpis = useMemo(() => {
    const avail = (items: ResourceItem[] = []) => items.filter((i) => i.status === "available").length;
    const shelterFree = (resources?.shelters ?? []).reduce(
      (sum, s) => sum + Math.max(0, Number(s.capacity ?? 0) - Number(s.occupied ?? 0)),
      0
    );
    const healthy = health.filter((h) => !h.degraded_mode && !["FAILED", "TIMEOUT"].includes(h.status)).length;
    return [
      { label: "Active incidents", value: String(incidents.filter((i) => !CLOSED.has(i.status ?? "")).length) },
      { label: "Rescue teams free", value: `${avail(resources?.teams)}/${resources?.teams?.length ?? 0}` },
      { label: "Ambulances free", value: `${avail(resources?.ambulances)}/${resources?.ambulances?.length ?? 0}` },
      { label: "Shelter spaces free", value: String(shelterFree) },
      { label: "Agents healthy", value: health.length ? `${healthy}/${health.length}` : "—" },
    ];
  }, [incidents, resources, health]);

  // Approved / pending counts come from the live recommendation list; the
  // blackboard itself carries no decision status.
  const decisionCounts = useMemo(() => {
    const recs = recommendations.filter((r) => r.incident_id === selectedId);
    return {
      approved: recs.filter((r) => r.status === "approved").length,
      pending: recs.filter((r) => r.status === "pending").length,
    };
  }, [recommendations, selectedId]);

  const nearestHelp = useMemo(() => {
    if (!selected || selected.lat == null || selected.lon == null || !resources) return [];
    const from: [number, number] = [selected.lon, selected.lat];
    const labels: Record<ResourceCategory, string> = {
      hospitals: "Hospital",
      shelters: "Shelter",
      teams: "Rescue team",
      ambulances: "Ambulance",
    };
    return (Object.keys(labels) as ResourceCategory[]).flatMap((cat) => {
      const items = resources[cat] ?? [];
      if (!items.length) return [];
      const best = items
        .map((it) => ({ it, km: kmBetween(from, [it.lon, it.lat]) }))
        .sort((a, b) => a.km - b.km)[0];
      return [{ kind: labels[cat], name: String(best.it.name || best.it.id), km: best.km }];
    });
  }, [selected, resources]);

  const latestWeather = useMemo(
    () => [...timeline].reverse().find((e) => e.source_type === "weather" && e.weather),
    [timeline]
  );

  const layerCounts = {
    severity: (selected ? selectedSeverity : activeSeverityGeojson)?.features.length ?? 0,
    routes: recommendations.filter((r) => r.agent_id === "AG-6" && r.details?.route_line).length,
    resources: resources
      ? resources.hospitals.length + resources.shelters.length + resources.teams.length + resources.ambulances.length
      : 0,
  };

  // ---- map tools (page-level; MapView only hands over the instance) -----
  const onMapReady = useCallback((map: MaplibreMap) => {
    mapRef.current = map;
    map.addSource("measure", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "measure-line",
      type: "line",
      source: "measure",
      paint: { "line-color": "#8ea8ff", "line-width": 2, "line-dasharray": [2, 2] },
    });
    map.addSource("replay", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "replay-dots",
      type: "circle",
      source: "replay",
      paint: {
        "circle-radius": 5,
        "circle-color": ["match", ["get", "source_type"], "weather", "#5eead4", "citizen", "#f97316", "#8ea8ff"],
        "circle-stroke-color": "#0b1226",
        "circle-stroke-width": 1.5,
        "circle-opacity": 0.85,
      },
    });
    setMapReady(true);
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !measuring) return;
    const onClick = (e: MapMouseEvent) => {
      const pt: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      setMeasurePts((pts) => (pts.length >= 2 ? [pt] : [...pts, pt]));
    };
    map.getCanvas().style.cursor = "crosshair";
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
      map.getCanvas().style.cursor = "";
    };
  }, [measuring, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    (map.getSource("measure") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features:
        measurePts.length === 2
          ? [{ type: "Feature", geometry: { type: "LineString", coordinates: measurePts }, properties: {} }]
          : [],
    });
  }, [measurePts, mapReady]);

  const measuredKm = measurePts.length === 2 ? kmBetween(measurePts[0], measurePts[1]) : null;

  const toggleMeasure = () => {
    setMeasuring((m) => !m);
    setMeasurePts([]);
  };

  // A WebGL canvas is only readable during the frame it was drawn in, so
  // read it inside the next render instead of turning on
  // preserveDrawingBuffer for every frame.
  const takeSnapshot = () => {
    const map = mapRef.current;
    if (!map) return;
    map.once("render", () => setSnapshotUrl(map.getCanvas().toDataURL("image/png")));
    map.triggerRepaint();
  };

  // Replay: events up to the slider's moment within the last 6 hours.
  const windowMs = REPLAY_HOURS * 3600 * 1000;
  const replayCutoff = now - windowMs + (replayAt / 100) * windowMs;
  // Replay stops by itself at "now": `running` is false once it gets there.
  const running = playing && replayAt < 100;
  const replaying = replayAt < 100 || running;
  const eventsSoFar = timeline.filter((e) => Date.parse(e.received_at) <= replayCutoff);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const pts = replaying ? eventsSoFar.filter((e) => e.latitude != null && e.longitude != null) : [];
    (map.getSource("replay") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: pts.map((e) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [e.longitude as number, e.latitude as number] },
        properties: { source_type: e.source_type },
      })),
    });
  }, [eventsSoFar, replaying, mapReady]);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      setReplayAt((v) => Math.min(100, v + 2));
    }, 250);
    return () => clearInterval(id);
  }, [running]);

  const play = () => {
    if (running) {
      setPlaying(false);
      return;
    }
    if (replayAt >= 100) setReplayAt(0);
    setPlaying(true);
  };

  const replayLabel = replayAt >= 100 ? "Now" : `${Math.round(((100 - replayAt) / 100) * REPLAY_HOURS * 60)}m ago`;

  const sevChips: { key: SevFilter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "critical", label: "Critical" },
    { key: "high", label: "High" },
    { key: "medium", label: "Medium" },
    { key: "low", label: "Low" },
  ];

  const selCls = selected?.severity == null ? null : severityClass(selected.severity);
  const selColor = selCls ? SEV_HEX[selCls] : "#8c909f";

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#070c1c]">
      <MapView
        resources={resources}
        recommendations={selectedId ? agents.map(([, r]) => r) : []}
        severityGeojson={selected ? selectedSeverity : activeSeverityGeojson}
        layersVisible={layersVisible}
        incidents={visibleIncidents}
        selectedIncidentId={selectedId}
        onSelectIncident={selectIncident}
        onReady={onMapReady}
      />
      <div className="pointer-events-none absolute inset-0 z-10 bg-[radial-gradient(ellipse_at_top,rgba(7,12,28,0.55),transparent_45%),linear-gradient(0deg,rgba(7,12,28,0.6),transparent_25%)]" />

      {/* Top bar: search, severity filter, live counts */}
      <div className={`absolute top-4 right-4 left-4 z-30 flex flex-wrap items-center gap-3 px-3 py-2 ${GLASS}`}>
        <label className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-xl bg-white/5 px-3 md:flex-none">
          <Search className="h-4 w-4 text-[#6f7ba3]" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search incidents or places"
            aria-label="Search incidents or places"
            className="w-full bg-transparent text-[13px] outline-none placeholder:text-[#6f7ba3]"
          />
        </label>
        <div className="flex items-center gap-1" role="radiogroup" aria-label="Severity filter">
          {sevChips.map((c) => (
            <button
              key={c.key}
              role="radio"
              aria-checked={sevFilter === c.key}
              onClick={() => setSevFilter(c.key)}
              className={`h-8 rounded-full px-3 text-[12px] font-semibold transition-colors ${
                sevFilter === c.key ? "bg-[#8ea8ff] text-[#0b1640]" : "bg-white/5 text-[#a9b4d6] hover:bg-white/10"
              }`}
            >
              {c.key !== "all" && (
                <span
                  className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle"
                  style={{ background: SEV_HEX[c.key] }}
                />
              )}
              {c.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          {kpis.map((k) => (
            <div key={k.label} className="rounded-xl bg-white/5 px-3 py-1">
              <div className="font-mono text-[14px] leading-5 font-semibold">{k.value}</div>
              <div className="text-[10px] text-[#6f7ba3]">{k.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Left column */}
      <div className="absolute top-[92px] bottom-24 left-4 z-20 flex w-[300px] max-w-[calc(100vw-2rem)] flex-col gap-3">
        <section className={`flex min-h-0 flex-1 flex-col overflow-hidden ${GLASS}`}>
          <div className="flex items-center gap-2 border-b border-[#8ea8ff]/10 px-4 py-3">
            <h3 className="flex-1 text-[13px] font-semibold">Incidents ({visibleIncidents.length})</h3>
            <span className="flex items-center gap-1.5 text-[11px] text-[#6f7ba3]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#4ade80]" /> live · every 5s
            </span>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {visibleIncidents.length === 0 && (
              <p className="p-3 text-[12px] text-[#a9b4d6]">
                {incidents.length === 0 ? "No incidents yet." : "No incidents match this search or filter."}
              </p>
            )}
            {visibleIncidents.map((inc) => {
              const cls = inc.severity == null ? null : severityClass(inc.severity);
              const active = inc.incident_id === selectedId;
              return (
                <button
                  key={inc.incident_id}
                  onClick={() => selectIncident(inc.incident_id)}
                  className={`mb-1 flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors ${
                    active ? "bg-[#8ea8ff]/15 ring-1 ring-[#8ea8ff]/50" : "hover:bg-white/5"
                  }`}
                >
                  <SeverityRing sev={inc.severity} label={inc.count} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold">{placeOf(inc)}</span>
                    <span className="block text-[11px] text-[#a9b4d6]">
                      {cls ? <span style={{ color: SEV_HEX[cls] }}>{SEV_LABEL[cls]}</span> : "Severity unknown"} ·{" "}
                      {inc.count} event{inc.count === 1 ? "" : "s"} · {relativeAge(inc.last_ts)}
                    </span>
                    <span className="block truncate font-mono text-[10px] text-[#6f7ba3]">{inc.incident_id}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section className={`px-3 py-3 ${GLASS}`}>
          <h3 className={`${CAPS} mb-1 px-1`}>Layers</h3>
          <Switch
            label="Severity heat layer"
            on={layersVisible.severity}
            count={layerCounts.severity}
            onChange={() => setLayersVisible((v) => ({ ...v, severity: !v.severity }))}
          />
          <Switch
            label="Routes"
            on={layersVisible.routes}
            count={layerCounts.routes}
            onChange={() => setLayersVisible((v) => ({ ...v, routes: !v.routes }))}
          />
          <Switch
            label="Resources"
            on={layersVisible.resources}
            count={layerCounts.resources}
            onChange={() => setLayersVisible((v) => ({ ...v, resources: !v.resources }))}
          />
        </section>

        {latestWeather?.weather && (
          <section className={`px-4 py-3 ${GLASS}`}>
            <div className="mb-1 flex items-center gap-2">
              <CloudRain className="h-4 w-4 text-[#5eead4]" aria-hidden />
              <span className="flex-1 text-[13px] font-semibold">{latestWeather.weather.location ?? "Weather"}</span>
              <span className="text-[11px] text-[#6f7ba3]">
                {relativeAge(Date.parse(latestWeather.received_at) / 1000)}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#d6dcf5]">
              {latestWeather.weather.wind_speed_kmh != null && (
                <span className="flex items-center gap-1">
                  <Wind className="h-3.5 w-3.5 text-[#6f7ba3]" aria-hidden /> {latestWeather.weather.wind_speed_kmh} km/h
                </span>
              )}
              {latestWeather.weather.temp_c != null && <span>{latestWeather.weather.temp_c}°C</span>}
              {latestWeather.weather.humidity_pct != null && <span>{latestWeather.weather.humidity_pct}% humidity</span>}
            </div>
            {latestWeather.weather.alert && <p className="mt-1 text-[12px] text-[#facc15]">{latestWeather.weather.alert}</p>}
          </section>
        )}
      </div>

      {/* Right sheet: selected incident */}
      {selected && (
        <aside
          className={`absolute top-[92px] right-4 bottom-24 z-20 flex w-[380px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden ${GLASS}`}
        >
          <div className="h-1" style={{ background: `linear-gradient(90deg, ${selColor}, transparent)` }} />
          <div className="flex items-start gap-2 px-4 pt-3">
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex items-center gap-2">
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase"
                  style={{ color: selColor, background: `color-mix(in srgb, ${selColor} 16%, transparent)` }}
                >
                  {selCls ? `${SEV_LABEL[selCls]} · ${selected.severity?.toFixed(2)}` : "Severity unknown"}
                </span>
                {selected.status && (
                  <span className="text-[10px] font-semibold tracking-wider text-[#a9b4d6] uppercase">
                    {selected.status.toLowerCase()}
                  </span>
                )}
              </div>
              <h2 className="truncate text-[18px] font-bold">{placeOf(selected)}</h2>
              <p className="text-[12px] text-[#a9b4d6]">
                {selected.count} event{selected.count === 1 ? "" : "s"} · {relativeAge(selected.last_ts)}
              </p>
              <p className="truncate font-mono text-[10px] text-[#6f7ba3]">{selected.incident_id}</p>
            </div>
            <button
              onClick={() => setSelectedId(null)}
              aria-label="Close incident detail"
              className="rounded-lg p-1 text-[#a9b4d6] hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
            <div className="flex gap-2">
              <span className="rounded-full bg-[#22c55e]/15 px-2.5 py-1 text-[11px] font-semibold text-[#4ade80]">
                {decisionCounts.approved} approved
              </span>
              <span className="rounded-full bg-[#eab308]/15 px-2.5 py-1 text-[11px] font-semibold text-[#facc15]">
                {decisionCounts.pending} pending
              </span>
            </div>

            {selectedState?.conflicts && selectedState.conflicts.length > 0 && (
              <div className="rounded-xl border border-[#ef4444]/50 bg-[#ef4444]/10 px-3 py-2">
                <div className="text-[11px] font-bold text-[#fca5a5]">
                  ⚠ {selectedState.conflicts.length} conflict{selectedState.conflicts.length > 1 ? "s" : ""}
                </div>
                {selectedState.conflicts.map((c, i) => (
                  <p key={i} className="mt-1 text-[11px] leading-4 text-[#d6dcf5]">
                    {c.rationale}
                  </p>
                ))}
              </div>
            )}

            {nearestHelp.length > 0 && (
              <div>
                <h3 className={`${CAPS} mb-2`}>Nearest help</h3>
                <div className="grid grid-cols-2 gap-2">
                  {nearestHelp.map((h) => (
                    <div key={h.kind} className="rounded-xl bg-white/5 px-3 py-2">
                      <div className="text-[10px] text-[#6f7ba3]">{h.kind}</div>
                      <div className="truncate text-[12px] font-semibold">{h.name}</div>
                      <div className="font-mono text-[11px] text-[#8ea8ff]">{h.km.toFixed(1)} km</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h3 className={`${CAPS} mb-2`}>Agent activity</h3>
              {agents.length === 0 && (
                <p className="text-[12px] text-[#a9b4d6]">
                  {selectedState ? "No agent output yet for this incident." : "Loading agent output…"}
                </p>
              )}
              <ol className="relative space-y-3 border-l border-[#8ea8ff]/25 pl-4">
                {agents.map(([agentId, rec]) => (
                  <li key={agentId} className="relative">
                    <span className="absolute top-1.5 -left-[21px] h-2.5 w-2.5 rounded-full bg-[#8ea8ff] ring-4 ring-[#0c1328]" />
                    <div className="flex items-center gap-2">
                      <span className="flex-1 font-mono text-[12px] font-semibold">
                        {agentId} · {rec.action || "no action"}
                      </span>
                      {rec.confidence > 0 && (
                        <span className="font-mono text-[10px] text-[#a9b4d6]">{rec.confidence.toFixed(2)}</span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-4 text-[#a9b4d6]">{rec.rationale}</p>
                  </li>
                ))}
              </ol>
            </div>
          </div>

          <div className="flex gap-2 border-t border-[#8ea8ff]/10 px-4 py-3">
            <Link
              href={`/incidents/${selected.incident_id}`}
              className="flex h-9 flex-1 items-center justify-center rounded-xl bg-[#8ea8ff] text-[13px] font-semibold text-[#0b1640] hover:bg-[#a9bcff]"
            >
              Open incident
            </Link>
            <button
              onClick={() => setSelectedId(null)}
              className="h-9 rounded-xl bg-white/5 px-4 text-[13px] text-[#d6dcf5] hover:bg-white/10"
            >
              Close
            </button>
          </div>
        </aside>
      )}

      {/* Bottom dock: measure, snapshot, centre, replay */}
      <div
        className={`absolute bottom-4 left-1/2 z-30 flex w-[min(760px,calc(100vw-2rem))] -translate-x-1/2 items-center gap-2 px-3 py-2 ${GLASS}`}
      >
        <button
          onClick={toggleMeasure}
          aria-pressed={measuring}
          className={`flex h-9 items-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold ${
            measuring ? "bg-[#8ea8ff] text-[#0b1640]" : "bg-white/5 text-[#d6dcf5] hover:bg-white/10"
          }`}
        >
          <Ruler className="h-4 w-4" aria-hidden />
          {!measuring
            ? "Measure"
            : measuredKm != null
              ? `${measuredKm.toFixed(2)} km`
              : measurePts.length === 1
                ? "Click a second point"
                : "Click two points"}
        </button>
        <button
          onClick={takeSnapshot}
          disabled={!mapReady}
          className="flex h-9 items-center gap-1.5 rounded-xl bg-white/5 px-3 text-[12px] font-semibold text-[#d6dcf5] hover:bg-white/10 disabled:opacity-40"
        >
          <Camera className="h-4 w-4" aria-hidden /> Snapshot
        </button>
        <button
          onClick={() => {
            const map = mapRef.current;
            if (map && selected?.lat != null && selected.lon != null) {
              map.flyTo({ center: [selected.lon, selected.lat], zoom: 12 });
            }
          }}
          disabled={!selected || selected.lat == null || selected.lon == null}
          aria-label="Centre on the selected incident"
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/5 text-[#d6dcf5] hover:bg-white/10 disabled:opacity-40"
        >
          <Crosshair className="h-4 w-4" />
        </button>
        <div className="mx-1 h-6 w-px bg-white/10" />
        <button
          onClick={play}
          aria-label={running ? "Pause replay" : "Replay the last 6 hours"}
          className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-[#8ea8ff] text-[#0b1640]"
        >
          {running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>
        <div className="flex min-w-0 flex-1 flex-col">
          <input
            type="range"
            min={0}
            max={100}
            value={replayAt}
            onChange={(e) => {
              setPlaying(false);
              setReplayAt(Number(e.target.value));
            }}
            aria-label="Replay position in the last 6 hours"
            className="w-full accent-[#8ea8ff]"
          />
          <div className="flex justify-between text-[10px] text-[#6f7ba3]">
            <span>6h ago</span>
            <span className="font-semibold text-[#d6dcf5]">
              {replayLabel} · {eventsSoFar.length} event{eventsSoFar.length === 1 ? "" : "s"}
            </span>
            <span>Now</span>
          </div>
        </div>
      </div>

      {/* Snapshot preview */}
      {snapshotUrl && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60 p-6">
          <div className={`max-w-3xl p-4 ${GLASS}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={snapshotUrl} alt="Map snapshot" className="max-h-[60vh] rounded-xl" />
            <div className="mt-3 flex justify-end gap-2">
              <a
                href={snapshotUrl}
                download="map-snapshot.png"
                className="flex h-9 items-center rounded-xl bg-[#8ea8ff] px-4 text-[13px] font-semibold text-[#0b1640]"
              >
                Download
              </a>
              <button
                onClick={() => setSnapshotUrl(null)}
                className="h-9 rounded-xl bg-white/5 px-4 text-[13px] text-[#d6dcf5] hover:bg-white/10"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
