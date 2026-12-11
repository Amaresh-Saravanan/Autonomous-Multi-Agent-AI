"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LngLatBounds, type GeoJSONSource, type Map as MaplibreMap } from "maplibre-gl";
import { ArrowLeft, Check, Route as RouteIcon, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useOperationsData } from "@/lib/operations-context";
import { decideRecommendation, fetchIncidents } from "@/lib/api";
import type { IncidentSummary, Recommendation } from "@/lib/types";
import MapView from "./MapView";
import type { LayersVisible } from "./LayersToggle";

// Route planning, "map with route sheet" redesign (glass look). Full-screen
// map (MapView still draws AG-6 route lines from details.route_line/blocked),
// a floating header with All/Blocked/Open filters, a right sheet of route
// cards and a details panel for the selected route, which is also outlined
// on the map. Everything the previous page had stays: the map, the AG-6
// route list with open/blocked status, incident id and rationale.
// [needs-backend: route-status entity] — "degraded" and dispatch states
// still have no backing model; only open/blocked is derivable (tracker BE-4).

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/85 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const CAPS = "text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6f7ba3]";
type Filter = "all" | "blocked" | "open";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "blocked", label: "Blocked" },
  { id: "open", label: "Open" },
];
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function kmBetween(a: [number, number], b: [number, number]): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function routeKm(line: [number, number][]): number {
  let km = 0;
  for (let i = 1; i < line.length; i++) km += kmBetween(line[i - 1], line[i]);
  return km;
}

function ageOf(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (Number.isNaN(mins)) return "";
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

function fmtPoint([lon, lat]: [number, number]): string {
  return `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}

export default function RoutesPage() {
  const { token, user } = useAuth();
  const { resources, recommendations, severityGeojson, ingestRecommendations } = useOperationsData();
  const [layersVisible] = useState<LayersVisible>({ severity: false, routes: true, resources: true });
  const [filter, setFilter] = useState<Filter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [map, setMap] = useState<MaplibreMap | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canDecide = user?.role === "operator" || user?.role === "admin";

  useEffect(() => {
    fetchIncidents(token).then(setIncidents).catch(console.error);
  }, [token]);

  const placeOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of incidents) m.set(i.incident_id, [i.district, i.state].filter(Boolean).join(", "));
    return (id: string) => m.get(id) || "Location not resolved yet";
  }, [incidents]);

  const routeRecs = useMemo(
    () =>
      recommendations
        .filter((r) => r.agent_id === "AG-6" && r.details?.route_line)
        // blocked first, then newest
        .sort((a, b) => Number(!!b.details?.blocked) - Number(!!a.details?.blocked) || b.created_at.localeCompare(a.created_at)),
    [recommendations]
  );
  const counts = {
    all: routeRecs.length,
    blocked: routeRecs.filter((r) => r.details?.blocked).length,
    open: routeRecs.filter((r) => !r.details?.blocked).length,
  };
  const shown = routeRecs.filter((r) => filter === "all" || (filter === "blocked") === !!r.details?.blocked);
  const selected = routeRecs.find((r) => r.rec_id === selectedId);

  // Highlight the selected route with a page-level layer under MapView's own.
  const onMapReady = useCallback((m: MaplibreMap) => {
    if (!m.getSource("route-focus")) {
      m.addSource("route-focus", { type: "geojson", data: EMPTY });
      m.addLayer(
        {
          id: "route-focus",
          type: "line",
          source: "route-focus",
          paint: { "line-color": "#8ea8ff", "line-width": 10, "line-opacity": 0.45, "line-blur": 2 },
          layout: { "line-cap": "round", "line-join": "round" },
        },
        m.getLayer("routes-line") ? "routes-line" : undefined
      );
    }
    setMap(m);
  }, []);

  useEffect(() => {
    if (!map) return;
    const line = selected?.details?.route_line;
    (map.getSource("route-focus") as GeoJSONSource | undefined)?.setData(
      line
        ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "LineString", coordinates: line }, properties: {} }] }
        : EMPTY
    );
    if (line && line.length > 0) {
      const bounds = line.reduce((b, p) => b.extend(p), new LngLatBounds(line[0], line[0]));
      map.fitBounds(bounds, { padding: { top: 120, bottom: 80, left: 80, right: 440 }, maxZoom: 14 });
    }
  }, [map, selected]);

  const decide = async (rec: Recommendation, action: "approve" | "reject") => {
    setBusy(true);
    setError(null);
    try {
      ingestRecommendations([await decideRecommendation(token, rec.rec_id, action)]);
    } catch (e) {
      setError(`Couldn't ${action} this route (${(e as Error).message}).`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#070c1c] text-[#eef1ff]">
      <MapView
        resources={resources}
        recommendations={recommendations}
        severityGeojson={severityGeojson}
        layersVisible={layersVisible}
        onReady={onMapReady}
      />

      {/* Floating header */}
      <div className={`${GLASS} absolute top-4 left-4 z-20 flex flex-wrap items-center gap-3 px-4 py-2.5`}>
        <RouteIcon size={16} className="text-[#8ea8ff]" />
        <div className="mr-2">
          <div className="text-[15px] font-bold">Routes</div>
          <div className="text-[11px] text-[#a9b4d6]">From the routing agent, AG-6</div>
        </div>
        <div className="flex rounded-xl bg-white/5 p-1" role="radiogroup" aria-label="Filter routes">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              role="radio"
              aria-checked={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`rounded-lg px-3 py-1 text-[12px] font-semibold ${
                filter === f.id ? "bg-[#8ea8ff] text-[#0b1640]" : "text-[#a9b4d6] hover:text-[#eef1ff]"
              }`}
            >
              {f.label} <span className="font-mono">{counts[f.id]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Right sheet: list, or the selected route's details */}
      <aside className={`${GLASS} absolute top-4 right-4 bottom-4 z-20 flex w-[380px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden`}>
        {selected ? (
          <div className="flex-1 overflow-y-auto p-4">
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="mb-3 inline-flex items-center gap-1 text-[11px] text-[#a9b4d6] hover:text-[#eef1ff]"
            >
              <ArrowLeft size={12} /> All routes
            </button>
            <div className="mb-1 flex items-center gap-2">
              <h2 className="flex-1 text-[16px] font-semibold">{placeOf(selected.incident_id)}</h2>
              <StatusChip blocked={!!selected.details?.blocked} />
            </div>
            <div className="mb-3 font-mono text-[11px] text-[#6f7ba3]">
              {selected.incident_id} · {ageOf(selected.created_at)}
            </div>
            <p className="mb-4 text-[13px] leading-5 text-[#d6dcf5]">{selected.rationale}</p>
            {/* NEW: route facts */}
            <dl className="mb-4 grid grid-cols-2 gap-3 text-[12px]">
              <Fact label="From" value={fmtPoint(selected.details!.route_line![0])} />
              <Fact label="To" value={fmtPoint(selected.details!.route_line![selected.details!.route_line!.length - 1])} />
              <Fact label="Length" value={`${routeKm(selected.details!.route_line!).toFixed(1)} km`} />
              <Fact label="Points" value={String(selected.details!.route_line!.length)} />
              <Fact label="Confidence" value={selected.confidence.toFixed(2)} />
              <Fact label="Decision" value={selected.status} />
            </dl>
            {error && (
              <p role="alert" className="mb-2 text-[12px] text-[#fca5a5]">
                {error}
              </p>
            )}
            {selected.status === "pending" && canDecide && (
              <div className="mb-2 flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => decide(selected, "approve")}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#8ea8ff] py-2 text-[12px] font-semibold text-[#0b1640] disabled:opacity-50"
                >
                  <Check size={13} /> Approve
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => decide(selected, "reject")}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[#8ea8ff]/30 bg-white/5 py-2 text-[12px] font-semibold disabled:opacity-50"
                >
                  <X size={13} /> Reject
                </button>
              </div>
            )}
            <Link
              href={`/incidents/${selected.incident_id}`}
              className="block rounded-lg border border-[#8ea8ff]/30 bg-white/5 py-2 text-center text-[12px] font-semibold hover:bg-white/10"
            >
              Open incident
            </Link>
          </div>
        ) : (
          <>
            <div className="border-b border-[#8ea8ff]/10 px-4 py-3">
              <h3 className={CAPS}>Routes, blocked first ({shown.length})</h3>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {shown.map((r) => {
                const line = r.details!.route_line!;
                return (
                  <button
                    key={r.rec_id}
                    type="button"
                    onClick={() => {
                      setSelectedId(r.rec_id);
                      setError(null);
                    }}
                    className={`mb-2 w-full rounded-xl border px-3 py-2.5 text-left hover:bg-white/5 ${
                      r.details?.blocked ? "border-[#ef4444]/40 bg-[#ef4444]/[0.06]" : "border-[#8ea8ff]/15 bg-white/[0.03]"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="flex-1 text-[13px] font-semibold">{placeOf(r.incident_id)}</span>
                      <StatusChip blocked={!!r.details?.blocked} />
                    </span>
                    <span className="mt-0.5 block font-mono text-[10px] text-[#6f7ba3]">{r.incident_id}</span>
                    <span className="mt-1 line-clamp-2 block text-[12px] text-[#a9b4d6]">{r.rationale}</span>
                    <span className="mt-2 flex items-center gap-2">
                      <span className="font-mono text-[10px] text-[#8ea8ff]">{routeKm(line).toFixed(1)} km</span>
                      <span className="h-1 flex-1 overflow-hidden rounded bg-white/10">
                        <i className="block h-full bg-[#8ea8ff]" style={{ width: `${Math.round(r.confidence * 100)}%` }} />
                      </span>
                      <span className="text-[10px] text-[#6f7ba3]">{ageOf(r.created_at)}</span>
                    </span>
                  </button>
                );
              })}
              {shown.length === 0 && (
                <p className="p-2 text-[13px] text-[#a9b4d6]">
                  {routeRecs.length === 0 ? "No active routes." : "No routes match this filter."}
                </p>
              )}
            </div>
          </>
        )}
      </aside>

      {/* Legend */}
      <div className={`${GLASS} absolute bottom-4 left-4 z-20 flex items-center gap-4 px-3 py-2 text-[11px]`}>
        <LegendLine color="#22C55E" label="Open" />
        <LegendLine color="#EF4444" label="Blocked" />
        <LegendLine color="#8ea8ff" label="Selected" />
      </div>
    </div>
  );
}

function StatusChip({ blocked }: { blocked: boolean }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
        blocked ? "bg-[#ef4444]/15 text-[#ef4444]" : "bg-[#22c55e]/15 text-[#4ade80]"
      }`}
    >
      {blocked ? "⊘ Blocked" : "✓ Open"}
    </span>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[#6f7ba3]">{label}</dt>
      <dd className="font-mono capitalize">{value}</dd>
    </div>
  );
}

function LegendLine({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <i className="h-1 w-5 rounded" style={{ background: color }} />
      {label}
    </span>
  );
}
