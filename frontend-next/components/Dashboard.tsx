"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  MOCK_MODE,
  approveRecommendation,
  rejectRecommendation,
  undoRecommendation,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { mockCommandSummary } from "@/lib/mock-fixtures";
import { useOperationsData } from "@/lib/operations-context";
import MapView from "./MapView";
import IngestForm from "./IngestForm";
import type { LayersVisible } from "./LayersToggle";
import ResourceSummaryTiles from "./command/ResourceSummaryTiles";
import CommandQueuePanel, { type CommandPanelTab } from "./command/CommandQueuePanel";
import DecisionsDrawer, { type DrawerSeverityFilter } from "./command/DecisionsDrawer";

const DRAWER_STORAGE_KEY = "commandDrawerOpen.v1";
const DRAWER_PREF_EVENT = "eoc:drawer-pref";
const UNDO_WINDOW_MS = 60_000;

function subscribeDrawerPref(callback: () => void): () => void {
  window.addEventListener("storage", callback);
  window.addEventListener(DRAWER_PREF_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(DRAWER_PREF_EVENT, callback);
  };
}

function readDrawerPref(): boolean {
  try {
    return localStorage.getItem(DRAWER_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

export default function Dashboard() {
  const { token, user } = useAuth();
  const {
    resources,
    commandSummary,
    recommendations,
    sentAlerts,
    activityLog,
    severityGeojson,
    ingestRecommendations,
    refreshCommandFeeds,
    onIngested,
  } = useOperationsData();

  const [layersVisible, setLayersVisible] = useState<LayersVisible>({
    severity: true,
    routes: true,
    resources: true,
  });
  const [tab, setTab] = useState<CommandPanelTab>("decisions");
  const [selectedRecId, setSelectedRecId] = useState<string | null>(null);
  const drawerOpen = useSyncExternalStore(
    subscribeDrawerPref,
    readDrawerPref,
    () => true
  );
  const [severityFilter, setSeverityFilter] = useState<DrawerSeverityFilter>("all");
  const [undoDeadlines, setUndoDeadlines] = useState<Record<string, number>>({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [busyRecId, setBusyRecId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [demoToolsOpen, setDemoToolsOpen] = useState(false);

  const drawerContainerRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Tick every second only while at least one 60-second undo timer is active.
  useEffect(() => {
    const active = Object.values(undoDeadlines).some((ts) => ts > Date.now());
    if (!active) return;
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      setUndoDeadlines((prev) => {
        let changed = false;
        const next: Record<string, number> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v > current) next[k] = v;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [undoDeadlines]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  function showToast(msg: string) {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }

  function setDrawerPersisted(next: boolean) {
    try {
      localStorage.setItem(DRAWER_STORAGE_KEY, String(next));
      window.dispatchEvent(new Event(DRAWER_PREF_EVENT));
    } catch {
      /* storage unavailable */
    }
  }

  const orderedRecs = useMemo(() => {
    const rank = (s: string) => (s === "pending" ? 0 : 1);
    return [...recommendations].sort(
      (a, b) => rank(a.status) - rank(b.status) || b.severity - a.severity
    );
  }, [recommendations]);

  const effectiveSelectedId =
    selectedRecId && orderedRecs.some((r) => r.rec_id === selectedRecId)
      ? selectedRecId
      : (orderedRecs[0]?.rec_id ?? null);

  const effectiveSummary = useMemo(
    () =>
      commandSummary ??
      (resources
        ? mockCommandSummary(resources)
        : {
            hospital_beds: { free: 0, total: 0 },
            shelter_spaces: { free: 0, total: 0 },
            response_teams: { ready: 0, dispatched: 0 },
            ambulances: { available: 0, total: 0 },
          }),
    [commandSummary, resources]
  );

  if (!user) return null;

  const criticalPending = orderedRecs.filter(
    (r) => r.severity >= 0.85 && r.status === "pending"
  ).length;

  async function handleApprove(recId: string) {
    setActionError(null);
    setBusyRecId(recId);
    try {
      const updated = await approveRecommendation(token, recId);
      setSelectedRecId(recId);
      ingestRecommendations([updated]);
      await refreshCommandFeeds();
      const now = Date.now();
      setNowMs(now);
      setUndoDeadlines((prev) => ({ ...prev, [recId]: now + UNDO_WINDOW_MS }));
      showToast(`Approved ${updated.agent_id}. Alert queued.`);
    } catch {
      setActionError("Could not approve this recommendation. Try again.");
    } finally {
      setBusyRecId(null);
    }
  }

  async function handleReject(recId: string, reason: string) {
    setActionError(null);
    setBusyRecId(recId);
    try {
      const updated = await rejectRecommendation(token, recId, reason);
      setSelectedRecId(recId);
      ingestRecommendations([updated]);
      await refreshCommandFeeds();
      const now = Date.now();
      setNowMs(now);
      setUndoDeadlines((prev) => ({ ...prev, [recId]: now + UNDO_WINDOW_MS }));
      showToast(`Rejected ${updated.agent_id}.`);
    } catch {
      setActionError("Could not reject this recommendation. Try again.");
    } finally {
      setBusyRecId(null);
    }
  }

  async function handleUndo(recId: string) {
    setActionError(null);
    setBusyRecId(recId);
    try {
      const updated = await undoRecommendation(token, recId);
      setSelectedRecId(recId);
      ingestRecommendations([updated]);
      await refreshCommandFeeds();
      setUndoDeadlines((prev) => {
        const next = { ...prev };
        delete next[recId];
        return next;
      });
      showToast(`Restored ${updated.agent_id} to pending.`);
    } catch {
      setActionError("Could not undo this decision.");
    } finally {
      setBusyRecId(null);
    }
  }

  function handleSelectFromListOrMap(recId: string) {
    setSelectedRecId(recId);
    setTab("decisions");
    setActionError(null);
  }

  const layerItems: Array<{
    key: keyof LayersVisible;
    label: string;
    swatch: "heat" | "route" | "resource";
  }> = [
    { key: "severity", label: "Severity heat", swatch: "heat" },
    { key: "routes", label: "Routes", swatch: "route" },
    { key: "resources", label: "Resources", swatch: "resource" },
  ];

  return (
    <div className="relative flex h-full w-full flex-col overflow-y-auto bg-console-surface-container-low lg:block lg:overflow-hidden">
      {/* Map canvas */}
      <section
        aria-label="Map of active incidents"
        className="relative h-[320px] w-full shrink-0 overflow-hidden sm:h-[380px] lg:absolute lg:inset-0 lg:h-auto"
      >
        <MapView
          resources={resources}
          recommendations={orderedRecs}
          severityGeojson={severityGeojson}
          layersVisible={layersVisible}
          selectedRecommendationId={effectiveSelectedId}
          onSelectRecommendation={handleSelectFromListOrMap}
        />

        {/* Top-left layer toggles */}
        <div className="absolute top-3 left-3 z-20 flex flex-wrap gap-2 lg:top-4 lg:left-4">
          {layerItems.map((item) => {
            const active = layersVisible[item.key];
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  setLayersVisible((prev) => ({
                    ...prev,
                    [item.key]: !prev[item.key],
                  }))
                }
                className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border bg-[color-mix(in_srgb,var(--cmd-surface)_90%,transparent)] px-3.5 text-[14px] shadow-sm backdrop-blur-md transition-colors ${
                  active
                    ? "text-console-on-surface"
                    : "border-[var(--cmd-border-strong)] text-console-outline"
                }`}
                style={
                  active
                    ? { borderColor: "color-mix(in srgb, var(--acc) 55%, var(--cmd-border-strong))" }
                    : undefined
                }
              >
                {item.swatch === "heat" && (
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ background: "var(--sev-critical)" }}
                    aria-hidden="true"
                  />
                )}
                {item.swatch === "route" && (
                  <span
                    className="h-0 w-3.5 border-t-[3px] border-dashed"
                    style={{ borderColor: "var(--acc)" }}
                    aria-hidden="true"
                  />
                )}
                {item.swatch === "resource" && (
                  <span
                    className="h-2.5 w-2.5 rounded-[3px] border-2"
                    style={{ borderColor: "var(--sev-low)" }}
                    aria-hidden="true"
                  />
                )}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Desktop floating resource tiles */}
        <div className="pointer-events-auto absolute top-16 left-4 z-20 hidden lg:block">
          <ResourceSummaryTiles summary={effectiveSummary} />
        </div>
      </section>

      {/* Mobile / tablet content flow below map */}
      <div className="flex flex-col gap-3 p-3 pb-10 lg:contents">
        <div className="lg:hidden">
          <ResourceSummaryTiles summary={effectiveSummary} />
        </div>

        <CommandQueuePanel
          tab={tab}
          onTabChange={setTab}
          recommendations={orderedRecs}
          selectedRecId={effectiveSelectedId}
          onSelectRec={handleSelectFromListOrMap}
          sentAlerts={sentAlerts}
          activityLog={activityLog}
          user={user}
          undoDeadlines={undoDeadlines}
          nowMs={nowMs}
          busyRecId={busyRecId}
          actionError={actionError}
          onApprove={handleApprove}
          onReject={handleReject}
          onUndo={handleUndo}
          onOpenDrawer={() => {
            setDrawerPersisted(true);
            drawerContainerRef.current?.scrollIntoView({ behavior: "smooth" });
          }}
          onToggleDemoTools={() => setDemoToolsOpen((v) => !v)}
          demoToolsOpen={demoToolsOpen}
          mockMode={MOCK_MODE}
        />

        <div ref={drawerContainerRef} className="lg:contents">
          <DecisionsDrawer
            open={drawerOpen}
            onToggleOpen={() => setDrawerPersisted(!drawerOpen)}
            filter={severityFilter}
            onFilterChange={setSeverityFilter}
            recommendations={orderedRecs}
            selectedRecId={effectiveSelectedId}
            onSelectRec={handleSelectFromListOrMap}
            mockMode={MOCK_MODE}
          />
        </div>
      </div>

      {/* Optional Demo Sensor popover from "DEMO TOOLS ▸" */}
      {demoToolsOpen && user.role !== "viewer" && (
        <div className="fixed right-4 bottom-14 z-40 lg:right-[472px] lg:bottom-16">
          <IngestForm inline onIngested={onIngested} />
        </div>
      )}

      {/* Bottom toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-12 left-1/2 z-40 -translate-x-1/2 rounded-[10px] border px-4 py-2.5 text-[14px] font-medium shadow-xl lg:ml-[-220px]"
          style={{
            borderColor: "color-mix(in srgb, var(--sev-low) 55%, transparent)",
            background: "color-mix(in srgb, var(--sev-low) 16%, var(--cmd-surface))",
            color: "var(--sev-low)",
          }}
        >
          {toast}
        </div>
      )}

      <div className="sr-only" role="status" aria-live="assertive">
        {criticalPending > 0
          ? `${criticalPending} critical alert${criticalPending > 1 ? "s" : ""} pending`
          : ""}
      </div>
    </div>
  );
}
