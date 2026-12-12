"use client";

import { useEffect, useRef, useState } from "react";
import {
  Map as MaplibreMap,
  Marker,
  Popup,
  setWorkerUrl,
  type GeoJSONSource,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type {
  IncidentSummary,
  Recommendation,
  ResourceCategory,
  ResourcesResponse,
} from "@/lib/types";

// maplibre-gl builds its worker URL as `new URL("./maplibre-gl-worker.mjs",
// import.meta.url)` with a dynamically constructed filename, which bundlers
// (webpack, Turbopack) can't statically detect to copy into the build output
// — the worker 404s silently and every tile request just hangs forever with
// no error. Pointing it at a manually-copied static copy (public/) is
// maplibre-gl's own documented workaround for this.
setWorkerUrl("/maplibre-gl-worker.mjs");

const RESOURCE_COLORS: Record<ResourceCategory, string> = {
  hospitals: "#EF4444",
  shelters: "#3B82F6",
  teams: "#A855F7",
  ambulances: "#F97316",
};

// ---------------------------------------------------------------------------
// Marker elements. maplibre sets `transform` on the element it is given to
// position it, so each marker is an empty host div (owned by maplibre) with the
// visual as its child. Severity is shown by colour AND shape: critical =
// solid + halo, high = solid, medium = ring, low = small dot.
// Hex values mirror the --sev-* tokens (CSS vars can't be used in maplibre
// paint, and these are plain DOM nodes built outside React).
// ---------------------------------------------------------------------------
const SEV_HEX = { critical: "#ff6b5e", high: "#ff9a3c", moderate: "#f2c744", low: "#4ad18a" };
const PRIMARY_HEX = "#adc6ff"; // --color-console-primary (dark)

function currentThemeIsLight(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.getAttribute("data-theme") === "light";
}

function webgl2Available(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return gl != null;
  } catch {
    return false;
  }
}

function wrapMarker(inner: HTMLElement): HTMLElement {
  const host = document.createElement("div");
  host.appendChild(inner);
  return host;
}

function severityMarkerEl(sev: number, selected = false): HTMLElement {
  const isLight = currentThemeIsLight();
  const bg = isLight ? "#ffffff" : "#1a1314";
  let color = SEV_HEX.low;
  let glyph = `<circle cx="12" cy="12" r="5" fill="${color}" />`;
  let size = 24;

  if (sev >= 0.85) {
    color = isLight ? "#b91c1c" : SEV_HEX.critical;
    size = selected ? 34 : 30;
    glyph = `<path d="M12 5l7 13H5z" fill="${color}" />`;
  } else if (sev >= 0.5) {
    color = isLight ? "#c2410c" : SEV_HEX.high;
    size = selected ? 30 : 26;
    glyph = `<path d="M12 5l6 7h-3.5v6h-5v-6H6z" fill="${color}" />`;
  } else if (sev >= 0.25) {
    color = isLight ? "#946200" : SEV_HEX.moderate;
    size = selected ? 28 : 24;
    glyph = `<path d="M12 5l7 7-7 7-7-7z" fill="${color}" />`;
  } else {
    color = isLight ? "#15803d" : SEV_HEX.low;
    size = selected ? 26 : 22;
    glyph = `<circle cx="12" cy="12" r="5" fill="${color}" />`;
  }

  const badge = document.createElement("div");
  badge.style.cssText = `width:${size}px;height:${size}px;box-sizing:border-box;border-radius:9999px;background:${bg};border:2.5px solid ${color};display:flex;align-items:center;justify-content:center;box-shadow:${selected ? `0 0 0 6px ${color}40` : `0 0 0 3px ${color}24`};`;
  badge.innerHTML = `<svg width="${Math.round(size * 0.56)}" height="${Math.round(size * 0.56)}" viewBox="0 0 24 24" aria-hidden="true">${glyph}</svg>`;
  return wrapMarker(badge);
}

// Incident pins take their severity colour when GET /incidents sends one
// (the shape still allows it to be missing, e.g. old mock data), else a
// neutral ring. The selected pin is filled with the primary colour and gets a
// dashed halo.
function incidentMarkerEl(selected: boolean, sev?: number): HTMLElement {
  const dot = document.createElement("div");
  const gap = currentThemeIsLight() ? "#ffffff" : "#0B0E14";
  const sevColor =
    sev == null ? "#8c909f" : sev >= 0.85 ? SEV_HEX.critical : sev >= 0.5 ? SEV_HEX.high : SEV_HEX.low;
  const color = selected ? PRIMARY_HEX : sevColor;
  dot.style.cssText = `width:14px;height:14px;box-sizing:border-box;border-radius:50%;border:3px solid ${color};background:${selected || sev != null ? color : gap};`;
  if (!selected && sev != null && sev >= 0.85) dot.style.boxShadow = `0 0 0 6px ${SEV_HEX.critical}40`;
  if (selected) {
    dot.style.outline = `1.5px dashed ${PRIMARY_HEX}`;
    dot.style.outlineOffset = "5px";
  }
  return wrapMarker(dot);
}

const RESOURCE_GLYPH: Record<ResourceCategory, string> = {
  hospitals: "M12 6v12M6 12h12",
  shelters: "M4 12l8-7 8 7v7H4z",
  teams: "M12 7.5a2.5 2.5 0 1 0 .01 0M7.5 18c0-2.6 2-4.2 4.5-4.2s4.5 1.6 4.5 4.2",
  ambulances: "M3 8h11v8H3zM14 11h4l3 3v2h-7z",
};

function resourceMarkerEl(category: ResourceCategory, color: string): HTMLElement {
  const box = document.createElement("div");
  const bg = currentThemeIsLight() ? "#ffffff" : "#151B27";
  box.style.cssText = `width:24px;height:24px;box-sizing:border-box;border-radius:6px;background:${bg};border:1.8px solid ${color};display:flex;align-items:center;justify-content:center;`;
  box.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${RESOURCE_GLYPH[category]}"/></svg>`;
  return wrapMarker(box);
}


interface MapViewProps {
  resources: ResourcesResponse | null;
  recommendations: Recommendation[];
  severityGeojson: GeoJSON.FeatureCollection | null;
  layersVisible: { severity: boolean; routes: boolean; resources: boolean };
  // Optional: incident pins (tracker 3.11.5 /map) and recommendation selection (/command).
  incidents?: IncidentSummary[];
  selectedIncidentId?: string | null;
  onSelectIncident?: (incidentId: string) => void;
  selectedRecommendationId?: string | null;
  onSelectRecommendation?: (recId: string) => void;
  // Optional: hands the map instance to the page once its style has loaded,
  // for page-level tools (measure, snapshot, replay). /command omits it.
  onReady?: (map: MaplibreMap) => void;
}

// Tunes CARTO's basemap colors to match our dark or light command theme
// without reloading the MapLibre instance or losing data layers.
function tuneBasemapPalette(map: MaplibreMap, isLight: boolean) {
  const style = map.getStyle();
  if (!style?.layers) return;
  const bg = isLight ? "#f1f5f9" : "#0F131B";
  const water = isLight ? "#cde2f7" : "#0A1626";
  const land = isLight ? "#e6ecf3" : "#111620";
  const road = isLight ? "#cbd5e1" : "#232B3D";
  const text = isLight ? "#475569" : "#5B6682";

  style.layers.forEach((layer) => {
    try {
      if (layer.type === "background") {
        map.setPaintProperty(layer.id, "background-color", bg);
      } else if (layer.type === "fill" && layer.id === "water") {
        map.setPaintProperty(layer.id, "fill-color", water);
      } else if (
        layer.type === "fill" &&
        (layer.id.includes("landuse") ||
          layer.id.includes("landcover") ||
          layer.id.includes("park"))
      ) {
        map.setPaintProperty(layer.id, "fill-color", land);
      } else if (layer.type === "line" && layer.id.includes("road")) {
        map.setPaintProperty(layer.id, "line-color", road);
      } else if (layer.type === "symbol") {
        map.setPaintProperty(layer.id, "text-color", text);
        map.setPaintProperty(layer.id, "text-halo-color", bg);
      }
    } catch {
      // not every layer accepts the paint prop we tried
    }
  });
}

// Basemap style. Defaults to CARTO's public dark style (third-party, subject to
// its terms and availability); set NEXT_PUBLIC_MAP_STYLE_URL to a self-hosted
// or licensed MapLibre style for production.
const DEFAULT_MAP_STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

export default function MapView({
  resources,
  recommendations,
  severityGeojson,
  layersVisible,
  incidents,
  selectedIncidentId,
  onSelectIncident,
  selectedRecommendationId,
  onSelectRecommendation,
  onReady,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MaplibreMap | null>(null);
  const loadedRef = useRef(false);
  const [mapLoaded, setMapLoaded] = useState(false);
  // Set when MapLibre can't start, most often because the browser has WebGL
  // turned off or unavailable. The page keeps working and shows a notice in
  // place of the map instead of crashing the whole route.
  const [mapFailed, setMapFailed] = useState(false);
  const [themeKey, setThemeKey] = useState<"dark" | "light">(() =>
    currentThemeIsLight() ? "light" : "dark"
  );
  const resourceMarkersRef = useRef<Marker[]>([]);
  const incidentMarkersRef = useRef<Marker[]>([]);
  const recMarkersRef = useRef<Map<string, Marker>>(new Map());
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  useEffect(() => {
    if (!containerRef.current) return;
    // MapLibre 6 needs WebGL2. Without it the constructor doesn't throw: it
    // logs a GPUInitializationError and hands back a map with no renderer,
    // which then crashes on the first marker or on remove(). Check first.
    if (!webgl2Available()) {
      queueMicrotask(() => setMapFailed(true));
      return;
    }
    let map: MaplibreMap;
    try {
      map = new MaplibreMap({
        container: containerRef.current,
        style: process.env.NEXT_PUBLIC_MAP_STYLE_URL || DEFAULT_MAP_STYLE,
        center: [80.295, 13.048],
        zoom: 11.4,
        pitch: 0,
      });
    } catch (err) {
      // MapLibre throws from its constructor when WebGL can't be created.
      // Without this the error escapes the effect and takes the page down.
      console.warn("Map could not start:", err);
      queueMicrotask(() => setMapFailed(true));
      return;
    }
    mapRef.current = map;

    map.on("load", () => {
      tuneBasemapPalette(map, currentThemeIsLight());
      map.addSource("severity", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "severity-fill",
        type: "fill",
        source: "severity",
        paint: {
          "fill-color": [
            "interpolate",
            ["linear"],
            ["get", "severity"],
            0,
            "#22C55E",
            0.5,
            "#EAB308",
            0.85,
            "#F97316",
            1,
            "#EF4444",
          ],
          "fill-opacity": 0.35,
        },
      });
      map.addSource("routes", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "routes-line",
        type: "line",
        source: "routes",
        paint: {
          "line-color": ["case", ["get", "blocked"], "#ff6b5e", "#6fb6ff"],
          "line-width": 3,
          "line-dasharray": [2, 1.5],
        },
      });
      loadedRef.current = true;
      setMapLoaded(true);
      onReadyRef.current?.(map);
    });

    const observer = new MutationObserver(() => {
      const nextLight = currentThemeIsLight();
      setThemeKey(nextLight ? "light" : "dark");
      if (loadedRef.current) tuneBasemapPalette(map, nextLight);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      loadedRef.current = false;
      setMapLoaded(false);
    };
  }, []);

  // Resource markers (hospitals/shelters/teams/ambulances)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !resources) return;
    resourceMarkersRef.current.forEach((m) => m.remove());
    resourceMarkersRef.current = [];
    (Object.entries(RESOURCE_COLORS) as [ResourceCategory, string][]).forEach(([category, color]) => {
      (resources[category] || []).forEach(
        (item) => {
          const marker = new Marker({ element: resourceMarkerEl(category, color) })
            .setLngLat([item.lon, item.lat])
            .setPopup(
              new Popup({ offset: 14 }).setText(
                `${category.slice(0, -1)}: ${item.name || item.id}`
              )
            )
            .addTo(map);
          resourceMarkersRef.current.push(marker);
        }
      );
    });
  }, [resources, themeKey]);

  // Incident pins (tracker 3.11.5 /map) — plots every known incident from
  // GET /incidents, not just ones with a live recommendation this session.
  // Selected pin uses the console-primary color, others a neutral outline
  // gray, matching the Kinetic Command palette.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !incidents) return;
    incidentMarkersRef.current.forEach((m) => m.remove());
    incidentMarkersRef.current = [];
    incidents.forEach((inc) => {
      if (inc.lat == null || inc.lon == null) return;
      const selected = inc.incident_id === selectedIncidentId;
      const marker = new Marker({ element: incidentMarkerEl(selected, inc.severity) })
        .setLngLat([inc.lon, inc.lat])
        .setPopup(
          new Popup({ offset: 14 }).setText(
            `${inc.incident_id}${inc.district ? ` — ${inc.district}` : ""}`
          )
        )
        .addTo(map);
      marker.getElement().style.cursor = "pointer";
      marker.getElement().addEventListener("click", () => onSelectIncident?.(inc.incident_id));
      incidentMarkersRef.current.push(marker);
    });
  }, [incidents, selectedIncidentId, onSelectIncident, themeKey]);

  // Resource marker visibility toggle
  useEffect(() => {
    resourceMarkersRef.current.forEach((m) => {
      m.getElement().style.display = layersVisible.resources ? "" : "none";
    });
  }, [layersVisible.resources]);

  // Severity heat layer visibility + data
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    map.setLayoutProperty(
      "severity-fill",
      "visibility",
      layersVisible.severity ? "visible" : "none"
    );
  }, [layersVisible.severity, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !severityGeojson) return;
    (map.getSource("severity") as GeoJSONSource).setData(
      severityGeojson
    );
  }, [severityGeojson, mapLoaded]);

  // Routes layer visibility + data (derived from AG-6 recommendations)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    map.setLayoutProperty(
      "routes-line",
      "visibility",
      layersVisible.routes ? "visible" : "none"
    );
  }, [layersVisible.routes, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const routesByIncident: Record<
      string,
      { route_line: [number, number][]; blocked: boolean }
    > = {};
    recommendations.forEach((rec) => {
      if (rec.agent_id === "AG-6" && rec.details?.route_line) {
        routesByIncident[rec.incident_id] = {
          route_line: rec.details.route_line,
          blocked: !!rec.details.blocked,
        };
      }
    });
    const features = Object.entries(routesByIncident).map(
      ([incidentId, r]) => ({
        type: "Feature" as const,
        geometry: { type: "LineString" as const, coordinates: r.route_line },
        properties: { incident_id: incidentId, blocked: r.blocked },
      })
    );
    (map.getSource("routes") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features,
    });
  }, [recommendations, mapLoaded]);

  // Recommendation pins (new incident locations)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    recMarkersRef.current.forEach((m) => m.remove());
    recMarkersRef.current.clear();
    recommendations.forEach((rec) => {
      if (!rec.geo?.coordinates || rec.geo.coordinates.length !== 2) return;
      const isSelected = rec.rec_id === selectedRecommendationId;
      const marker = new Marker({
        element: severityMarkerEl(rec.severity, isSelected),
      })
        .setLngLat(rec.geo.coordinates)
        .setPopup(
          new Popup({ offset: 16 }).setText(
            `${rec.title ?? rec.action} (${rec.severity.toFixed(2)})`
          )
        )
        .addTo(map);
      marker.getElement().style.cursor = "pointer";
      marker.getElement().addEventListener("click", () => {
        onSelectRecommendation?.(rec.rec_id);
      });
      recMarkersRef.current.set(rec.rec_id, marker);
    });
  }, [recommendations, selectedRecommendationId, onSelectRecommendation, themeKey, mapLoaded]);

  const hasIncidents =
    (incidents ?? []).some((inc) => inc.lat != null && inc.lon != null) ||
    recommendations.some((rec) => rec.geo != null);

  return (
    <>
      {/* MapLibre sets this element's inline `position` to "relative" itself,
          overriding a Tailwind `absolute` class, so it is sized with
          h-full/w-full; the parent must have a definite height. */}
      <div
        ref={containerRef}
        className="absolute inset-0 h-full w-full bg-console-surface-container-low"
      />
      {mapFailed && (
        <div
          role="status"
          className="absolute inset-0 z-10 flex items-center justify-center p-6 text-center"
        >
          <div className="max-w-xs rounded-lg border border-console-outline-variant/40 bg-console-surface/90 px-4 py-3 font-console-body-sm text-[12px] text-console-on-surface-variant shadow-lg backdrop-blur-xl">
            The map can&apos;t load in this browser because WebGL is turned off or
            not supported. Everything else on this page still works.
          </div>
        </div>
      )}
      {!hasIncidents && !mapFailed && (
        <div
          role="status"
          className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-console-outline-variant/40 bg-console-surface/90 px-console-md py-1 font-console-body-sm text-[11px] text-console-on-surface-variant shadow-lg backdrop-blur-xl"
        >
          No active incidents
        </div>
      )}
    </>
  );
}
