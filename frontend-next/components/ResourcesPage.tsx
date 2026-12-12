"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Map as MaplibreMap } from "maplibre-gl";
import { AlertTriangle, MapPin, Search, Sparkles, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useOperationsData } from "@/lib/operations-context";
import { ApiError, assignResource, fetchIncidents, updateResource, updateSupply, type ResourceUpdate } from "@/lib/api";
import type { IncidentSummary, ResourceCategory, ResourceItem } from "@/lib/types";
import MapView from "./MapView";

// Resources, "map and list" redesign (glass look). Left: category chips with
// counts, the resource list (type, status or capacity with a bar, distance
// to the most severe open incident) and supplies. Right: a large map, a
// low-capacity alert and a details card where operators update a resource.
// Everything the previous page had stays: per-category counts, supplies,
// the per-category list and the under-20%-free capacity warning. Operators
// can also send a team or ambulance to an incident (or release it), set
// their agency's supply stock, and see AG-5's pending allocation advice.

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const CAPS = "text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6f7ba3]";
const LABELS: Record<ResourceCategory, string> = {
  hospitals: "Hospitals",
  shelters: "Shelters",
  teams: "Teams",
  ambulances: "Ambulances",
};
const SINGULAR: Record<ResourceCategory, string> = {
  hospitals: "Hospital",
  shelters: "Shelter",
  teams: "Rescue team",
  ambulances: "Ambulance",
};
const CATEGORIES: ResourceCategory[] = ["hospitals", "shelters", "teams", "ambulances"];
const STATUS_OPTIONS: Partial<Record<ResourceCategory, string[]>> = {
  teams: ["available", "deployed"],
  ambulances: ["available", "dispatched", "offline"],
};
const STATUS_TONE: Record<string, string> = {
  available: "#4ade80",
  deployed: "#fb923c",
  dispatched: "#fb923c",
  offline: "#8c909f",
};
const LAYERS = { severity: false, routes: false, resources: true };
const CLOSED = new Set(["RESOLVED", "CLOSED"]);

type Entry = { category: ResourceCategory; item: ResourceItem };

// Free-fraction for capacity alerts; teams and ambulances are status-only.
function freeFraction(category: ResourceCategory, item: ResourceItem): number | null {
  if (category === "hospitals") {
    const cap = Number(item.capacity ?? 0);
    return cap > 0 ? Number(item.free_beds ?? 0) / cap : null;
  }
  if (category === "shelters") {
    const cap = Number(item.capacity ?? 0);
    return cap > 0 ? (cap - Number(item.occupied ?? 0)) / cap : null;
  }
  return null;
}

function statusLine(category: ResourceCategory, item: ResourceItem): string {
  if (category === "hospitals") return `${item.free_beds}/${item.capacity} beds free`;
  if (category === "shelters") {
    const capacity = Number(item.capacity ?? 0);
    const occupied = Number(item.occupied ?? 0);
    return `${capacity - occupied}/${capacity} spaces free`;
  }
  const status = String(item.status ?? "");
  return item.assigned_incident_id ? `${status} · on ${String(item.assigned_incident_id).slice(0, 8)}` : status;
}

function kmBetween(a: [number, number], b: [number, number]): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function CapacityBar({ frac }: { frac: number }) {
  const low = frac < 0.2;
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded bg-white/10">
      <i
        className="block h-full"
        style={{ width: `${Math.round(frac * 100)}%`, background: low ? "#ef4444" : "#8ea8ff" }}
      />
    </span>
  );
}

export default function ResourcesPage() {
  const { token, user } = useAuth();
  const { resources, recommendations } = useOperationsData();
  const [activeCategory, setActiveCategory] = useState<ResourceCategory>("hospitals");
  const [query, setQuery] = useState("");
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  // Saved edits, layered over the shared snapshot until it next refreshes.
  const [edits, setEdits] = useState<Record<string, ResourceItem>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [map, setMap] = useState<MaplibreMap | null>(null);
  const [assignTo, setAssignTo] = useState("");
  const [supplyOverride, setSupplyOverride] = useState<Record<string, number> | null>(null);
  const [supplyKey, setSupplyKey] = useState("");
  const [supplyQty, setSupplyQty] = useState("");
  const [supplyMsg, setSupplyMsg] = useState<string | null>(null);
  const canEdit = user?.role === "operator" || user?.role === "admin";

  useEffect(() => {
    fetchIncidents(token).then(setIncidents).catch(console.error);
  }, [token]);

  const merged = useMemo(() => {
    if (!resources) return null;
    const out = { ...resources };
    for (const cat of CATEGORIES) out[cat] = resources[cat].map((it) => edits[it.id] ?? it);
    return out;
  }, [resources, edits]);

  // Distances are measured to the most severe open incident with a location.
  const focus = useMemo(() => {
    const open = incidents.filter((i) => !CLOSED.has(i.status ?? "") && i.lat != null && i.lon != null);
    open.sort((a, b) => (b.severity ?? 0) - (a.severity ?? 0));
    return open[0];
  }, [incidents]);
  const distanceKm = useCallback(
    (item: ResourceItem) =>
      focus && focus.lat != null && focus.lon != null
        ? kmBetween([item.lon, item.lat], [focus.lon, focus.lat])
        : null,
    [focus]
  );

  const list: Entry[] = useMemo(() => {
    if (!merged) return [];
    const q = query.trim().toLowerCase();
    return merged[activeCategory]
      .filter((item) => !q || String(item.name ?? item.id).toLowerCase().includes(q))
      .map((item) => ({ category: activeCategory, item }))
      .sort((a, b) => (distanceKm(a.item) ?? 0) - (distanceKm(b.item) ?? 0));
  }, [merged, activeCategory, query, distanceKm]);

  const lowCapacity: Entry[] = useMemo(() => {
    if (!merged) return [];
    return (["hospitals", "shelters"] as const).flatMap((cat) =>
      merged[cat].filter((it) => (freeFraction(cat, it) ?? 1) < 0.2).map((item) => ({ category: cat, item }))
    );
  }, [merged]);

  let selected: Entry | undefined;
  if (merged && selectedId) {
    for (const cat of CATEGORIES) {
      const item = merged[cat].find((it) => it.id === selectedId);
      if (item) {
        selected = { category: cat, item };
        break;
      }
    }
  }

  const openIncidents = useMemo(
    () => incidents.filter((i) => !CLOSED.has(i.status ?? "")).sort((a, b) => (b.severity ?? 0) - (a.severity ?? 0)),
    [incidents]
  );
  // AG-5 (resource allocation) advice still waiting for a decision.
  const allocationAdvice = useMemo(
    () => recommendations.filter((r) => r.agent_id === "AG-5" && r.status === "pending").slice(0, 3),
    [recommendations]
  );

  const select = (entry: Entry) => {
    setSelectedId(entry.item.id);
    setError(null);
    setAssignTo(String(entry.item.assigned_incident_id ?? focus?.incident_id ?? ""));
    const { category, item } = entry;
    setDraft(
      category === "hospitals"
        ? String(item.free_beds ?? "")
        : category === "shelters"
          ? String(item.occupied ?? "")
          : String(item.status ?? "")
    );
    map?.flyTo({ center: [item.lon, item.lat], zoom: 13 });
  };

  const save = async () => {
    if (!selected) return;
    const { category, item } = selected;
    let change: ResourceUpdate;
    if (category === "hospitals" || category === "shelters") {
      const n = Number(draft);
      if (!Number.isInteger(n) || n < 0) {
        setError("Enter a whole number, 0 or more.");
        return;
      }
      change = category === "hospitals" ? { free_beds: n } : { occupied: n };
    } else {
      change = { status: draft };
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await updateResource(token, category, item.id, change);
      setEdits((e) => ({ ...e, [item.id]: { ...item, ...updated } }));
    } catch (e) {
      const code = e instanceof ApiError ? e.status : undefined;
      setError(
        code === 403
          ? "You can only change your own agency's resources."
          : code === 422
            ? "That value is out of range for this resource."
            : "Couldn't save the change."
      );
    } finally {
      setSaving(false);
    }
  };

  const assign = async (incidentId: string | null) => {
    if (!selected || (selected.category !== "teams" && selected.category !== "ambulances")) return;
    const { category, item } = selected;
    setSaving(true);
    setError(null);
    try {
      const updated = await assignResource(token, category, item.id, incidentId);
      setEdits((e) => ({ ...e, [item.id]: { ...item, ...updated } }));
      setDraft(String(updated.status ?? ""));
    } catch (e) {
      const code = e instanceof ApiError ? e.status : undefined;
      setError(
        code === 403
          ? "You can only send your own agency's units."
          : code === 409
            ? "That unit is offline or the incident is already resolved."
            : "Couldn't save the assignment."
      );
    } finally {
      setSaving(false);
    }
  };

  const saveSupply = async () => {
    const key = supplyKey.trim().toLowerCase().replace(/\s+/g, "_");
    const n = Number(supplyQty);
    if (!/^[a-z0-9_-]{1,50}$/.test(key) || !Number.isInteger(n) || n < 0) {
      setSupplyMsg("Pick a supply and enter a whole number, 0 or more.");
      return;
    }
    setSupplyMsg(null);
    try {
      setSupplyOverride(await updateSupply(token, key, n));
      setSupplyQty("");
      setSupplyMsg("Saved your agency's stock.");
    } catch (e) {
      setSupplyMsg(e instanceof ApiError && e.status === 403 ? "Only operators and admins can change supplies." : "Couldn't save the stock.");
    }
  };

  if (!merged) {
    return (
      <div className="flex h-full items-center justify-center bg-[#070c1c]">
        <p className="text-[13px] text-[#a9b4d6]">Loading…</p>
      </div>
    );
  }

  const supplies = Object.entries(supplyOverride ?? merged.supplies ?? {});
  const maxSupply = Math.max(1, ...supplies.map(([, v]) => v));

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden bg-[radial-gradient(ellipse_at_10%_0%,rgba(142,168,255,0.10),transparent_40%),#070c1c] p-6 text-[#eef1ff]">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-[24px] font-bold">Resources</h1>
          <p className="text-[12px] text-[#a9b4d6]">
            {focus ? `Distances are to the most severe open incident (${focus.incident_id}).` : "Hospitals, shelters, teams, ambulances and supplies."}
          </p>
        </div>
        <label className="flex h-9 min-w-[240px] items-center gap-2 rounded-xl border border-[#8ea8ff]/20 bg-white/5 px-3">
          <Search size={14} className="text-[#6f7ba3]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${LABELS[activeCategory].toLowerCase()}`}
            className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-[#6f7ba3]"
          />
        </label>
        <Link
          href="/map"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#8ea8ff]/30 bg-white/5 px-3 text-[12px] font-semibold hover:bg-white/10"
        >
          <MapPin size={14} /> View on map
        </Link>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[420px_1fr]">
        {/* Left: chips, list, supplies */}
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
          <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Resource type">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                role="tab"
                aria-selected={activeCategory === cat}
                onClick={() => setActiveCategory(cat)}
                className={`flex items-center justify-between rounded-xl px-3 py-2 text-[12px] font-semibold transition ${
                  activeCategory === cat ? "bg-[#8ea8ff] text-[#0b1640]" : "bg-white/5 text-[#a9b4d6] hover:bg-white/10"
                }`}
              >
                {LABELS[cat]}
                <span className="font-mono">{merged[cat].length}</span>
              </button>
            ))}
          </div>

          <section className={`${GLASS} overflow-hidden`}>
            {list.map((entry) => {
              const { category, item } = entry;
              const frac = freeFraction(category, item);
              const low = frac !== null && frac < 0.2;
              const km = distanceKm(item);
              const status = String(item.status ?? "");
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => select(entry)}
                  className={`flex w-full flex-col gap-1.5 border-b border-[#8ea8ff]/[0.07] px-4 py-3 text-left last:border-0 hover:bg-white/5 ${
                    selectedId === item.id ? "bg-[#8ea8ff]/10" : low ? "bg-[#ef4444]/[0.08]" : ""
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className="flex-1 text-[13px] font-semibold">{String(item.name ?? item.id)}</span>
                    {km != null && <span className="font-mono text-[10px] text-[#8ea8ff]">{km.toFixed(1)} km</span>}
                  </span>
                  {frac !== null ? (
                    <>
                      <span className={`font-mono text-[11px] ${low ? "font-bold text-[#ef4444]" : "text-[#a9b4d6]"}`}>
                        {low && "⚠ "}
                        {statusLine(category, item)}
                      </span>
                      <CapacityBar frac={frac} />
                    </>
                  ) : (
                    <span className="flex items-center gap-1.5 text-[11px] capitalize" style={{ color: STATUS_TONE[status] ?? "#a9b4d6" }}>
                      <i className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_TONE[status] ?? "#a9b4d6" }} />
                      {statusLine(category, item)}
                    </span>
                  )}
                </button>
              );
            })}
            {list.length === 0 && <p className="px-4 py-3 text-[12px] text-[#a9b4d6]">No {LABELS[activeCategory].toLowerCase()} match.</p>}
          </section>

          {(supplies.length > 0 || canEdit) && (
            <section className={`${GLASS} p-4`}>
              <h2 className={`${CAPS} mb-3`}>Supplies (all agencies)</h2>
              <div className="flex flex-col gap-2.5">
                {supplies.map(([key, value]) => (
                  <div key={key}>
                    <div className="mb-1 flex text-[12px]">
                      <span className="flex-1 capitalize text-[#a9b4d6]">{key.replace(/_/g, " ")}</span>
                      <span className="font-mono font-semibold">{value.toLocaleString()}</span>
                    </div>
                    <CapacityBar frac={value / maxSupply} />
                  </div>
                ))}
              </div>
              {canEdit && (
                <form
                  className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#8ea8ff]/10 pt-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveSupply();
                  }}
                >
                  <label className="sr-only" htmlFor="supply-key">Supply</label>
                  <input
                    id="supply-key"
                    list="supply-keys"
                    value={supplyKey}
                    onChange={(e) => setSupplyKey(e.target.value)}
                    placeholder="Supply, e.g. water"
                    maxLength={50}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-[#8ea8ff]/30 bg-[#0c1328] px-2 text-[12px]"
                  />
                  <datalist id="supply-keys">
                    {supplies.map(([k]) => (
                      <option key={k} value={k} />
                    ))}
                  </datalist>
                  <label className="sr-only" htmlFor="supply-qty">Your agency&apos;s stock</label>
                  <input
                    id="supply-qty"
                    type="number"
                    min={0}
                    value={supplyQty}
                    onChange={(e) => setSupplyQty(e.target.value)}
                    placeholder="Our stock"
                    className="h-8 w-24 rounded-lg border border-[#8ea8ff]/30 bg-[#0c1328] px-2 font-mono text-[12px]"
                  />
                  <button type="submit" className="h-8 rounded-lg bg-[#8ea8ff] px-3 text-[12px] font-semibold text-[#0b1640]">
                    Set
                  </button>
                  {supplyMsg && <p role="status" className="w-full text-[11px] text-[#a9b4d6]">{supplyMsg}</p>}
                </form>
              )}
            </section>
          )}

          {allocationAdvice.length > 0 && (
            <section className={`${GLASS} p-4`}>
              <h2 className={`${CAPS} mb-3 flex items-center gap-1.5`}>
                <Sparkles size={12} className="text-[#8ea8ff]" /> AG-5 allocation advice
              </h2>
              <ul className="flex flex-col gap-2">
                {allocationAdvice.map((r) => (
                  <li key={r.rec_id} className="text-[12px]">
                    <Link href={`/incidents/${encodeURIComponent(r.incident_id)}`} className="font-semibold hover:underline">
                      {r.title ?? r.action}
                    </Link>
                    <p className="line-clamp-2 text-[11px] text-[#a9b4d6]">{r.summary ?? r.rationale}</p>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[10px] text-[#6f7ba3]">Approve or reject it on the incident page.</p>
            </section>
          )}
        </div>

        {/* Right: map with the alert and details card on top */}
        <section className={`${GLASS} relative min-h-[420px] overflow-hidden p-0`}>
          <MapView
            resources={merged}
            recommendations={[]}
            severityGeojson={null}
            layersVisible={LAYERS}
            incidents={focus ? [focus] : []}
            selectedIncidentId={focus?.incident_id ?? null}
            onReady={setMap}
          />

          {lowCapacity.length > 0 && (
            <div className="absolute top-3 right-3 left-3 z-20 flex items-start gap-2 rounded-xl border border-[#ef4444]/50 bg-[#1a0d14]/90 px-3 py-2 text-[12px] backdrop-blur-xl">
              <AlertTriangle size={14} className="mt-0.5 flex-none text-[#ef4444]" />
              <span>
                <b className="text-[#fca5a5]">{lowCapacity.length} under 20% free: </b>
                {lowCapacity.map((e, i) => (
                  <button key={e.item.id} type="button" onClick={() => select(e)} className="underline-offset-2 hover:underline">
                    {String(e.item.name ?? e.item.id)}
                    {i < lowCapacity.length - 1 ? ", " : ""}
                  </button>
                ))}
              </span>
            </div>
          )}

          {/* NEW: details card with the live update */}
          {selected && (
            <div className={`${GLASS} absolute right-3 bottom-3 z-20 w-[320px] p-4`}>
              <div className="mb-2 flex items-start gap-2">
                <div className="flex-1">
                  <div className={CAPS}>{SINGULAR[selected.category]}</div>
                  <div className="text-[15px] font-semibold">{String(selected.item.name ?? selected.item.id)}</div>
                </div>
                <button type="button" aria-label="Close details" onClick={() => setSelectedId(null)} className="text-[#6f7ba3] hover:text-[#eef1ff]">
                  <X size={16} />
                </button>
              </div>
              <dl className="mb-3 grid grid-cols-2 gap-2 text-[12px]">
                <div>
                  <dt className="text-[#6f7ba3]">Now</dt>
                  <dd className="font-mono capitalize">{statusLine(selected.category, selected.item)}</dd>
                </div>
                <div>
                  <dt className="text-[#6f7ba3]">Distance</dt>
                  <dd className="font-mono">
                    {distanceKm(selected.item) != null ? `${distanceKm(selected.item)!.toFixed(1)} km` : "–"}
                  </dd>
                </div>
              </dl>
              {canEdit ? (
                <div className="flex flex-col gap-2">
                  <label className="text-[11px] text-[#a9b4d6]">
                    {selected.category === "hospitals"
                      ? `Free beds (of ${selected.item.capacity})`
                      : selected.category === "shelters"
                        ? `People in the shelter (of ${selected.item.capacity})`
                        : "Status"}
                  </label>
                  {STATUS_OPTIONS[selected.category] ? (
                    <select
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      className="h-9 rounded-lg border border-[#8ea8ff]/30 bg-[#0c1328] px-2 text-[13px] capitalize"
                    >
                      {STATUS_OPTIONS[selected.category]!.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="number"
                      min={0}
                      max={Number(selected.item.capacity ?? 0) || undefined}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      className="h-9 rounded-lg border border-[#8ea8ff]/30 bg-[#0c1328] px-2 font-mono text-[13px]"
                    />
                  )}
                  {error && <p role="alert" className="text-[11px] text-[#fca5a5]">{error}</p>}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={save}
                      className="flex-1 rounded-lg bg-[#8ea8ff] py-2 text-[12px] font-semibold text-[#0b1640] disabled:opacity-50"
                    >
                      {saving ? "Saving…" : "Update"}
                    </button>
                    {focus && (
                      <Link
                        href={`/incidents/${focus.incident_id}`}
                        className="flex-1 rounded-lg border border-[#8ea8ff]/30 bg-white/5 py-2 text-center text-[12px] font-semibold"
                      >
                        Open incident
                      </Link>
                    )}
                  </div>
                  {(selected.category === "teams" || selected.category === "ambulances") && (
                    <div className="mt-1 flex flex-col gap-2 border-t border-[#8ea8ff]/10 pt-2">
                      <label htmlFor="assign-incident" className="text-[11px] text-[#a9b4d6]">
                        Send to incident
                      </label>
                      <select
                        id="assign-incident"
                        value={assignTo}
                        onChange={(e) => setAssignTo(e.target.value)}
                        className="h-9 rounded-lg border border-[#8ea8ff]/30 bg-[#0c1328] px-2 text-[12px]"
                      >
                        <option value="">Choose an open incident</option>
                        {openIncidents.map((i) => (
                          <option key={i.incident_id} value={i.incident_id}>
                            {[i.district, i.state].filter(Boolean).join(", ") || i.incident_id.slice(0, 8)} · severity{" "}
                            {(i.severity ?? 0).toFixed(2)}
                          </option>
                        ))}
                      </select>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={saving || !assignTo}
                          onClick={() => assign(assignTo)}
                          className="flex-1 rounded-lg bg-[#fb923c] py-2 text-[12px] font-semibold text-[#1a0d05] disabled:opacity-50"
                        >
                          {selected.category === "teams" ? "Deploy" : "Dispatch"}
                        </button>
                        {Boolean(selected.item.assigned_incident_id) && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => assign(null)}
                            className="flex-1 rounded-lg border border-[#8ea8ff]/30 bg-white/5 py-2 text-[12px] font-semibold disabled:opacity-50"
                          >
                            Release
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-[#6f7ba3]">Only operators and admins can change resources.</p>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
