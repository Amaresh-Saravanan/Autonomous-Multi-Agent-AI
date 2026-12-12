"use client";

import Link from "next/link";
import { ArrowLeft, Loader2 } from "lucide-react";
import type { AlertDeliveryRow, AlertItem, CurrentUser } from "@/lib/types";
import SeverityBadge from "./SeverityBadge";

/** Format an ISO timestamp into Indian Standard Time display when no server label is present. */
export function formatAlertIst(iso: string, preformatted?: string): string {
  if (preformatted) return preformatted;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  const datePart = d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
  const timePart = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
  return `${datePart} · ${timePart} IST`;
}

function DeliveryStatusPill({ row }: { row: AlertDeliveryRow }) {
  const tone =
    row.status === "delivered"
      ? "bg-(--ar-ok-bg) text-(--ar-ok-fg)"
      : row.status === "retrying"
        ? "bg-(--ar-warn-bg) text-(--ar-warn-fg)"
        : "bg-(--ar-err-bg) text-(--ar-err-fg)";
  return (
    <span
      className={`inline-flex h-[22px] items-center rounded-[6px] px-2 font-mono text-[11px] font-medium ${tone}`}
    >
      {row.status_label}
    </span>
  );
}

/** Right-hand (and mobile overlay sheet) detail panel for the selected alert. */
export default function AlertDetailPanel({
  alert,
  deliveries,
  loadingDeliveries,
  userRole,
  canViewerAck,
  busyAction,
  actionError,
  onAcknowledge,
  onRetry,
  onBack,
  isMobileSheet = false,
}: {
  alert: AlertItem;
  deliveries: AlertDeliveryRow[];
  loadingDeliveries: boolean;
  userRole: CurrentUser["role"];
  canViewerAck: boolean;
  busyAction: "ack" | "retry" | null;
  actionError: string | null;
  onAcknowledge: () => void;
  onRetry: () => void;
  onBack?: () => void;
  isMobileSheet?: boolean;
}) {
  const isViewer = userRole === "viewer";
  const isAcknowledged = Boolean(alert.acknowledged_by);
  const hasFailed =
    deliveries.some((d) => d.status === "failed") ||
    alert.channel_summaries.some((c) => c.status === "failed");
  const canAck = isViewer ? canViewerAck : true;
  const ackDisabled = isAcknowledged || !canAck || busyAction !== null;

  return (
    <aside
      aria-label="Alert details"
      className={`flex flex-1 flex-col gap-4 rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) p-5 [scrollbar-color:var(--ar-subtle-border)_transparent] [scrollbar-width:thin] ${
        isMobileSheet ? "h-full overflow-y-auto" : "min-h-0 overflow-y-auto"
      }`}
    >
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-(--ar-subtle-border) px-2.5 py-1 text-[12px] font-semibold text-(--ar-body-soft) hover:text-console-on-surface lg:hidden"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Back to alerts
        </button>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <SeverityBadge level={alert.severity} inline suffix={alert.hazard} />
          <h2 className="mt-1 text-[18px] font-semibold leading-[24px] text-console-on-surface">
            {alert.title}
          </h2>
          <div className="mt-1 font-mono text-[12px] text-(--ar-muted)">
            {alert.source} · {formatAlertIst(alert.created_at, alert.created_at_ist)}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span
            className={`inline-flex h-[22px] items-center rounded-[6px] px-2 font-mono text-[11px] font-medium ${
              isAcknowledged
                ? "bg-(--ar-ok-bg) text-(--ar-ok-fg)"
                : "bg-(--ar-warn-bg) text-(--ar-warn-fg)"
            }`}
          >
            {isAcknowledged ? "Acknowledged" : "Unacknowledged"}
          </span>
          {alert.acknowledged_by && (
            <span className="font-mono text-[11px] text-(--ar-muted)">
              by {alert.acknowledged_by}
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-2">
        <Link
          href={`/incidents/${encodeURIComponent(alert.incident_id)}`}
          className="block rounded-[10px] border border-(--ar-subtle-border) p-3 transition-colors hover:border-(--ar-selected-border) hover:bg-(--ar-selected-bg)"
        >
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
            LINKED INCIDENT
          </div>
          <div className="mt-1 text-[13px] font-semibold text-console-on-surface">
            {alert.incident_code ?? alert.incident_id}
            {typeof alert.incident_event_count === "number"
              ? ` · ${alert.incident_event_count} events`
              : ""}
          </div>
        </Link>

        {alert.recommendation_id ? (
          <Link
            href={`/recommendations?id=${encodeURIComponent(alert.recommendation_id)}`}
            className="block rounded-[10px] border border-(--ar-selected-border) bg-(--ar-selected-bg) p-3 transition-colors hover:brightness-110"
          >
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
              RECOMMENDATION
            </div>
            <div className="mt-1 text-[13px] font-semibold text-console-primary">
              {alert.recommendation_status ?? "Awaiting approval"} →
            </div>
          </Link>
        ) : (
          <div className="rounded-[10px] border border-(--ar-subtle-border) p-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
              RECOMMENDATION
            </div>
            <div className="mt-1 text-[13px] font-semibold text-(--ar-muted)">
              No linked decision
            </div>
          </div>
        )}
      </div>

      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
          DELIVERY LOG
        </div>
        {loadingDeliveries ? (
          <div className="space-y-2 py-2" aria-busy="true" aria-label="Loading delivery log">
            <div className="h-8 rounded bg-console-surface-container/60 motion-safe:animate-pulse" />
            <div className="h-8 rounded bg-console-surface-container/60 motion-safe:animate-pulse" />
          </div>
        ) : deliveries.length === 0 ? (
          <div className="border-t border-(--ar-card-border) py-3 text-[13px] text-(--ar-muted)">
            No external delivery attempts recorded.
          </div>
        ) : (
          <table className="w-full border-collapse text-[13px]">
            <thead className="sr-only">
              <tr>
                <th>Recipient</th>
                <th>Channel</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((row) => (
                <tr key={row.id} className="border-t border-(--ar-card-border)">
                  <td className="py-[9px] pr-2 text-console-on-surface">{row.recipient}</td>
                  <td className="py-[9px] pr-2 text-(--ar-muted)">{row.channel}</td>
                  <td className="py-[9px] text-right sm:text-left">
                    <DeliveryStatusPill row={row} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-[8px] border border-(--ar-err-border) bg-(--ar-err-bg) px-3 py-2 text-[12px] text-(--ar-err-fg)"
        >
          {actionError}
        </div>
      )}

      {isViewer && !canViewerAck && !isAcknowledged && (
        <div className="text-[12px] text-(--ar-muted)">
          Scoped to {alert.agency_name ?? "target agency"}. Viewers can acknowledge alerts for their own agency only.
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-[10px] pt-2">
        <button
          type="button"
          onClick={onAcknowledge}
          disabled={ackDisabled}
          className="inline-flex h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-(--ar-btn-primary-bg) bg-(--ar-btn-primary-bg) px-4 text-[13px] font-semibold text-(--ar-btn-primary-fg) transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {busyAction === "ack" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          {isAcknowledged ? "Acknowledged" : "Acknowledge"}
        </button>

        {!isViewer && hasFailed && (
          <button
            type="button"
            onClick={onRetry}
            disabled={busyAction !== null}
            className="inline-flex h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-(--ar-subtle-border) bg-transparent px-4 text-[13px] font-semibold text-console-on-surface transition-colors hover:bg-console-surface-container/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "retry" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            Retry failed
          </button>
        )}

        {!isViewer && (
          <Link
            href={`/incidents/${encodeURIComponent(alert.incident_id)}`}
            className="inline-flex h-[36px] items-center justify-center rounded-[8px] border border-(--ar-subtle-border) px-4 text-[13px] font-semibold text-console-on-surface transition-colors hover:bg-console-surface-container/60"
          >
            Open incident
          </Link>
        )}
      </div>
    </aside>
  );
}
