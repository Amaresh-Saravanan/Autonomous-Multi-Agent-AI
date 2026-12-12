"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  acknowledgeAlert,
  fetchAlertCounts,
  fetchAlertDeliveries,
  fetchAlerts,
  MOCK_MODE,
  retryAlert,
  type AlertWindow,
} from "@/lib/api";
import { useOperationsData } from "@/lib/operations-context";
import type { AlertCounts, AlertDeliveryRow, AlertItem, AlertSeverityLevel } from "@/lib/types";
import SeverityBadge from "./SeverityBadge";
import AlertDetailPanel from "./AlertDetailPanel";

const DEMO_AGENCY_ID = "city_emergency_mgmt";

function HazardIconBox({ hazard, severity }: { hazard: string; severity: AlertSeverityLevel }) {
  const norm = hazard.toLowerCase();
  const isCritical = severity === "critical";
  const boxStyle = isCritical
    ? { background: "var(--sev-critical)", borderColor: "var(--sev-critical)" }
    : severity === "high"
      ? {
          background: "color-mix(in srgb, var(--sev-high) 18%, transparent)",
          borderColor: "var(--sev-high)",
        }
      : severity === "medium"
        ? {
            background: "color-mix(in srgb, var(--sev-moderate) 14%, transparent)",
            borderColor: "var(--sev-moderate)",
          }
        : {
            background: "color-mix(in srgb, var(--sev-low) 14%, transparent)",
            borderColor: "var(--sev-low)",
          };
  const stroke = isCritical
    ? "var(--sev-critical-ink)"
    : severity === "high"
      ? "var(--sev-high)"
      : severity === "medium"
        ? "var(--sev-moderate)"
        : "var(--sev-low)";

  let icon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3 2 20h20L12 3zM12 10v5M12 18v.5" />
    </svg>
  );
  if (norm.includes("earth") || norm.includes("quake")) {
    icon = (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 12h4l2-6 3 12 3-9 2 3h6" />
      </svg>
    );
  } else if (norm.includes("cycl") || norm.includes("storm")) {
    icon = (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3a9 9 0 0 1 9 9M12 7a5 5 0 0 1 5 5M12 11a1 1 0 0 1 1 1M12 21a9 9 0 0 1-9-9M12 17a5 5 0 0 1-5-5" />
      </svg>
    );
  } else if (norm.includes("flood") || norm.includes("rain")) {
    icon = (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 15c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2M2 19c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2" />
      </svg>
    );
  }

  return (
    <div
      className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] border-[1.33px]"
      style={boxStyle}
    >
      {icon}
    </div>
  );
}

function relativeAge(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "just now";
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.round(hrs / 24);
  return `${days} d ago`;
}

function channelChipClass(status: "ok" | "retrying" | "failed"): string {
  if (status === "ok") return "bg-(--ar-ok-bg) text-(--ar-ok-fg)";
  if (status === "retrying") return "bg-(--ar-warn-bg) text-(--ar-warn-fg)";
  return "bg-(--ar-err-bg) text-(--ar-err-fg)";
}

const WINDOW_LABELS: Record<AlertWindow, string> = {
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
};

export default function AlertsPage() {
  const { token, user } = useAuth();
  const { lastWsEventAt, wsStatus } = useOperationsData();

  const [severityFilter, setSeverityFilter] = useState<"critical" | "high" | "">("");
  const [unacknowledgedOnly, setUnacknowledgedOnly] = useState(false);
  const [deliveryFailedOnly, setDeliveryFailedOnly] = useState(false);
  const [since, setSince] = useState<AlertWindow>("24h");

  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [counts, setCounts] = useState<AlertCounts>({
    all: 0,
    critical: 0,
    high: 0,
    unacknowledged: 0,
    delivery_failed: 0,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [deliveries, setDeliveries] = useState<AlertDeliveryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"ack" | "retry" | null>(null);

  const [secondsAgo, setSecondsAgo] = useState(0);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set());
  const seenIdsRef = useRef<Set<string>>(new Set());
  const firstFetchDoneRef = useRef(false);

  const loadData = useCallback(
    async (opts: { isWsUpdate?: boolean } = {}) => {
      if (!user) return;
      try {
        const [rows, nextCounts] = await Promise.all([
          fetchAlerts(token, {
            severity: severityFilter,
            unacknowledged: unacknowledgedOnly,
            delivery_failed: deliveryFailedOnly,
            since,
          }),
          fetchAlertCounts(token, since),
        ]);
        setLoadError(null);

        if (opts.isWsUpdate && firstFetchDoneRef.current) {
          const fresh = rows.filter((r) => !seenIdsRef.current.has(r.id)).map((r) => r.id);
          if (fresh.length > 0) {
            setHighlightedIds(new Set(fresh));
            setTimeout(() => {
              setHighlightedIds((prev) => {
                const next = new Set(prev);
                fresh.forEach((id) => next.delete(id));
                return next;
              });
            }, 3500);
          }
        }
        seenIdsRef.current = new Set(rows.map((r) => r.id));
        firstFetchDoneRef.current = true;

        setAlerts(rows);
        setCounts(nextCounts);
        setSecondsAgo(0);
        setSelectedId((prev) => {
          if (prev && rows.some((r) => r.id === prev)) return prev;
          return rows[0]?.id ?? null;
        });
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Could not load alerts.");
      } finally {
        setLoading(false);
      }
    },
    [user, token, severityFilter, unacknowledgedOnly, deliveryFailedOnly, since]
  );

  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      if (active) void loadData();
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [loadData]);

  // Refresh in place on live WebSocket alerts (skipped when WS isn't firing in mock mode).
  useEffect(() => {
    if (!firstFetchDoneRef.current) return;
    let active = true;
    const t = setTimeout(() => {
      if (active) void loadData({ isWsUpdate: true });
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastWsEventAt]);

  // Tick the "updated N s ago" counter every second.
  useEffect(() => {
    const id = setInterval(() => {
      setSecondsAgo((s) => s + 1);
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const selectedAlert = useMemo(
    () => alerts.find((a) => a.id === selectedId) ?? alerts[0] ?? null,
    [alerts, selectedId]
  );

  useEffect(() => {
    if (!selectedAlert) return;
    let cancelled = false;
    fetchAlertDeliveries(token, selectedAlert.id)
      .then((rows) => {
        if (!cancelled) {
          setDeliveries(rows);
          setLoadingDeliveries(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          if (selectedAlert.deliveries) setDeliveries(selectedAlert.deliveries);
          setLoadingDeliveries(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, selectedAlert]);

  const allActive = !severityFilter && !unacknowledgedOnly && !deliveryFailedOnly;

  function selectAll() {
    setSeverityFilter("");
    setUnacknowledgedOnly(false);
    setDeliveryFailedOnly(false);
  }

  function viewerCanAck(alert: AlertItem): boolean {
    if (!user || user.role !== "viewer") return true;
    const userAgency = user.agency.toLowerCase();
    const target = (alert.target_agency ?? "").toLowerCase();
    const agencyName = (alert.agency_name ?? "").toLowerCase();
    if (!target && !agencyName) return true;
    if (MOCK_MODE) {
      return target === DEMO_AGENCY_ID;
    }
    return (
      userAgency === target ||
      userAgency === agencyName ||
      (agencyName !== "" && userAgency.includes(agencyName)) ||
      (target !== "" && userAgency.includes(target))
    );
  }

  async function handleAcknowledge() {
    if (!selectedAlert) return;
    setBusyAction("ack");
    setActionError(null);
    try {
      const updated = await acknowledgeAlert(token, selectedAlert.id);
      setAlerts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      const nextCounts = await fetchAlertCounts(token, since);
      setCounts(nextCounts);
      setSecondsAgo(0);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not acknowledge alert.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetry() {
    if (!selectedAlert) return;
    setBusyAction("retry");
    setActionError(null);
    try {
      const res = await retryAlert(token, selectedAlert.id);
      setAlerts((prev) => prev.map((a) => (a.id === res.alert.id ? res.alert : a)));
      setDeliveries(res.deliveries);
      const nextCounts = await fetchAlertCounts(token, since);
      setCounts(nextCounts);
      setSecondsAgo(0);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Retry failed.");
    } finally {
      setBusyAction(null);
    }
  }

  const userRole = user?.role ?? "viewer";

  return (
    <div className="flex h-full flex-col overflow-hidden bg-console-surface text-console-on-surface">
      {/* Header */}
      <header className="flex min-h-[64px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-(--ar-card-border) px-4 py-2 lg:h-[64px] lg:px-7 lg:py-0">
        <h1 className="text-[20px] font-semibold leading-[26px] tracking-normal text-console-on-surface">
          Alerts
        </h1>
        <div
          className="flex items-center gap-2 text-[12px] font-medium text-(--ar-live-fg)"
          aria-live="off"
        >
          <span
            className={`h-2 w-2 rounded-full bg-(--ar-ok-dot) ${
              wsStatus === "live" ? "motion-safe:animate-pulse" : ""
            }`}
            aria-hidden="true"
          />
          <span>Live · updated {secondsAgo} s ago</span>
        </div>
      </header>

      {/* Filter bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 pb-3 pt-4 lg:px-7">
        <div role="group" aria-label="Filter alerts" className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={allActive}
            onClick={selectAll}
            className={`inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors ${
              allActive
                ? "border-(--ar-selected-border) bg-(--ar-pill-active-bg) font-semibold text-console-primary"
                : "border-(--ar-subtle-border) bg-transparent text-(--ar-body-soft) hover:bg-console-surface-container/60"
            }`}
          >
            <span>All</span>
            <span className="font-mono text-[12px]">{counts.all}</span>
          </button>

          <button
            type="button"
            aria-pressed={severityFilter === "critical"}
            onClick={() => setSeverityFilter((s) => (s === "critical" ? "" : "critical"))}
            className={`inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors ${
              severityFilter === "critical"
                ? "border-(--ar-selected-border) bg-(--ar-pill-active-bg) font-semibold text-console-primary"
                : "border-(--ar-subtle-border) bg-transparent text-(--ar-body-soft) hover:bg-console-surface-container/60"
            }`}
          >
            <span aria-hidden="true" style={{ color: "var(--sev-critical)" }}>
              ▲
            </span>
            <span>Critical</span>
            <span className="font-mono text-[12px]">{counts.critical}</span>
          </button>

          <button
            type="button"
            aria-pressed={severityFilter === "high"}
            onClick={() => setSeverityFilter((s) => (s === "high" ? "" : "high"))}
            className={`inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors ${
              severityFilter === "high"
                ? "border-(--ar-selected-border) bg-(--ar-pill-active-bg) font-semibold text-console-primary"
                : "border-(--ar-subtle-border) bg-transparent text-(--ar-body-soft) hover:bg-console-surface-container/60"
            }`}
          >
            <span aria-hidden="true" style={{ color: "var(--sev-high)" }}>
              ↑
            </span>
            <span>High</span>
            <span className="font-mono text-[12px]">{counts.high}</span>
          </button>

          <button
            type="button"
            aria-pressed={unacknowledgedOnly}
            onClick={() => setUnacknowledgedOnly((v) => !v)}
            className={`inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors ${
              unacknowledgedOnly
                ? "border-(--ar-selected-border) bg-(--ar-pill-active-bg) font-semibold text-console-primary"
                : "border-(--ar-subtle-border) bg-transparent text-(--ar-body-soft) hover:bg-console-surface-container/60"
            }`}
          >
            <span>Unacknowledged</span>
            <span className="font-mono text-[12px]">{counts.unacknowledged}</span>
          </button>

          <button
            type="button"
            aria-pressed={deliveryFailedOnly}
            onClick={() => setDeliveryFailedOnly((v) => !v)}
            className={`inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors ${
              deliveryFailedOnly
                ? "border-(--ar-selected-border) bg-(--ar-pill-active-bg) font-semibold text-console-primary"
                : "border-(--ar-subtle-border) bg-transparent text-(--ar-body-soft) hover:bg-console-surface-container/60"
            }`}
          >
            <span>Delivery failed</span>
            <span className="font-mono text-[12px]">{counts.delivery_failed}</span>
          </button>
        </div>

        <label className="inline-flex items-center">
          <span className="sr-only">Time range</span>
          <select
            aria-label="Time range"
            value={since}
            onChange={(e) => setSince(e.target.value as AlertWindow)}
            className="h-[30px] cursor-pointer rounded-full border border-(--ar-subtle-border) bg-(--ar-card-bg) px-3 text-[13px] text-(--ar-body-soft) hover:border-(--ar-selected-border)"
          >
            <option value="24h">{WINDOW_LABELS["24h"]}</option>
            <option value="7d">{WINDOW_LABELS["7d"]}</option>
            <option value="30d">{WINDOW_LABELS["30d"]}</option>
          </select>
        </label>
      </div>

      {loadError && (
        <div
          role="alert"
          className="mx-4 mb-3 flex items-center justify-between gap-3 rounded-[10px] border border-(--ar-err-border) bg-(--ar-err-bg) px-4 py-2.5 text-[13px] text-(--ar-err-fg) lg:mx-7"
        >
          <span>Failed to load alerts: {loadError}</span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-(--ar-err-border) px-2.5 py-1 text-[12px] font-semibold hover:opacity-90"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Retry
          </button>
        </div>
      )}

      {/* Split panel */}
      <div className="relative grid min-h-0 flex-1 grid-cols-1 gap-5 px-4 pb-6 lg:grid-cols-[minmax(0,640px)_minmax(0,1fr)] lg:px-7">
        {/* Alert list */}
        <section
          aria-label="Alerts list"
          className="flex min-h-0 flex-col gap-[10px] overflow-y-auto pb-8 pr-1 [scrollbar-color:var(--ar-subtle-border)_transparent] [scrollbar-width:thin]"
        >
          {loading ? (
            Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                aria-hidden="true"
                className="flex gap-[14px] rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) p-[14px] motion-safe:animate-pulse"
              >
                <div className="h-[34px] w-[34px] shrink-0 rounded-[9px] bg-console-surface-container" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-36 rounded bg-console-surface-container" />
                  <div className="h-4 w-3/4 rounded bg-console-surface-container" />
                  <div className="h-3 w-1/2 rounded bg-console-surface-container" />
                </div>
              </div>
            ))
          ) : alerts.length === 0 ? (
            <div className="rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) px-5 py-8 text-center text-[14px] text-(--ar-muted)">
              {since === "24h" && allActive
                ? "No alerts in the last 24 hours"
                : `No alerts in the ${WINDOW_LABELS[since].toLowerCase()}`}
            </div>
          ) : (
            alerts.map((alert) => {
              const isSelected = selectedAlert?.id === alert.id;
              const isHighlighted = highlightedIds.has(alert.id);
              const meta = [
                alert.source,
                alert.location,
                alert.context,
                alert.acknowledged_by ? `acknowledged by ${alert.acknowledged_by}` : "",
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <button
                  key={alert.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(alert.id);
                    setActionError(null);
                    setMobileSheetOpen(true);
                  }}
                  aria-current={isSelected ? "true" : undefined}
                  className={`flex w-full cursor-pointer items-start gap-[14px] rounded-[12px] border p-[14px] text-left transition-colors ${
                    isSelected
                      ? "border-(--ar-selected-border) bg-(--ar-selected-bg)"
                      : "border-(--ar-card-border) bg-(--ar-card-bg) hover:border-(--ar-subtle-border)"
                  } ${isHighlighted ? "ring-2 ring-(--ar-selected-border)" : ""}`}
                >
                  <HazardIconBox hazard={alert.hazard} severity={alert.severity} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <SeverityBadge level={alert.severity} inline suffix={alert.hazard} />
                      <span className="shrink-0 font-mono text-[12px] text-(--ar-muted)">
                        {relativeAge(alert.created_at)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[14px] font-semibold leading-[20px] text-console-on-surface">
                      {alert.title}
                    </div>
                    {meta && (
                      <div className="text-[12px] leading-[18px] text-(--ar-muted)">{meta}</div>
                    )}
                    {alert.channel_summaries.length > 0 && (
                      <div className="mt-[8px] flex flex-wrap gap-[6px]">
                        {alert.channel_summaries.map((ch) => (
                          <span
                            key={`${alert.id}-${ch.channel}`}
                            className={`inline-flex h-[22px] items-center rounded-[6px] px-2 font-mono text-[11px] font-medium ${channelChipClass(
                              ch.status
                            )}`}
                          >
                            {ch.label}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </section>

        {/* Desktop detail panel */}
        <div className="hidden min-h-0 lg:flex lg:flex-col">
          {selectedAlert ? (
            <AlertDetailPanel
              alert={selectedAlert}
              deliveries={deliveries}
              loadingDeliveries={loadingDeliveries}
              userRole={userRole}
              canViewerAck={viewerCanAck(selectedAlert)}
              busyAction={busyAction}
              actionError={actionError}
              onAcknowledge={() => void handleAcknowledge()}
              onRetry={() => void handleRetry()}
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) p-6 text-[14px] text-(--ar-muted)">
              Select an alert to inspect delivery logs and actions.
            </div>
          )}
        </div>

        {/* Mobile / <1024px overlay sheet */}
        {mobileSheetOpen && selectedAlert && (
          <div className="absolute inset-0 z-20 bg-console-surface p-4 pb-8 lg:hidden">
            <AlertDetailPanel
              alert={selectedAlert}
              deliveries={deliveries}
              loadingDeliveries={loadingDeliveries}
              userRole={userRole}
              canViewerAck={viewerCanAck(selectedAlert)}
              busyAction={busyAction}
              actionError={actionError}
              onAcknowledge={() => void handleAcknowledge()}
              onRetry={() => void handleRetry()}
              onBack={() => setMobileSheetOpen(false)}
              isMobileSheet
            />
          </div>
        )}
      </div>
    </div>
  );
}
