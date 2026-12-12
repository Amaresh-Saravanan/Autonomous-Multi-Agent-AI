"use client";

import { useState, type FormEvent } from "react";
import SeverityBadge, { SEVERITY_META, severityClass } from "@/components/SeverityBadge";
import type { ActivityItem, CurrentUser, Recommendation, SentAlert } from "@/lib/types";

export type CommandPanelTab = "decisions" | "alerts" | "activity";

interface CommandQueuePanelProps {
  tab: CommandPanelTab;
  onTabChange: (tab: CommandPanelTab) => void;
  recommendations: Recommendation[];
  selectedRecId: string | null;
  onSelectRec: (recId: string) => void;
  sentAlerts: SentAlert[];
  activityLog: ActivityItem[];
  user: CurrentUser;
  undoDeadlines: Record<string, number>;
  nowMs: number;
  busyRecId: string | null;
  actionError: string | null;
  onApprove: (recId: string) => Promise<void>;
  onReject: (recId: string, reason: string) => Promise<void>;
  onUndo: (recId: string) => Promise<void>;
  onOpenDrawer: () => void;
  onToggleDemoTools: () => void;
  demoToolsOpen: boolean;
  mockMode: boolean;
}

function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  return new Date(ms).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function StatusPill({ status }: { status: Recommendation["status"] }) {
  const color =
    status === "approved"
      ? "var(--sev-low)"
      : status === "rejected"
        ? "var(--sev-critical)"
        : "var(--color-console-outline)";
  return (
    <span
      className="shrink-0 font-console-data-tabular text-[11px] uppercase tracking-[0.08em]"
      style={{ color }}
    >
      {status}
    </span>
  );
}

export default function CommandQueuePanel({
  tab,
  onTabChange,
  recommendations,
  selectedRecId,
  onSelectRec,
  sentAlerts,
  activityLog,
  user,
  undoDeadlines,
  nowMs,
  busyRecId,
  actionError,
  onApprove,
  onReject,
  onUndo,
  onOpenDrawer,
  onToggleDemoTools,
  demoToolsOpen,
  mockMode,
}: CommandQueuePanelProps) {
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const pendingRecs = recommendations.filter((r) => r.status === "pending");
  const topPending = pendingRecs.slice(0, 4);
  const selectedRec = recommendations.find((r) => r.rec_id === selectedRecId) ?? null;
  const visibleQueue =
    selectedRec && !topPending.some((r) => r.rec_id === selectedRec.rec_id)
      ? [...pendingRecs.slice(0, 3), selectedRec]
      : topPending.length > 0
        ? topPending
        : recommendations.slice(0, 4);

  const selected = selectedRec ?? visibleQueue[0] ?? recommendations[0] ?? null;

  const canDecide = user.role === "admin" || user.role === "operator";
  const canSeeDemoTools = user.role !== "viewer";

  const selectedUndoDeadline = selected ? undoDeadlines[selected.rec_id] : undefined;
  const undoSecondsLeft = selectedUndoDeadline
    ? Math.max(0, Math.ceil((selectedUndoDeadline - nowMs) / 1000))
    : 0;

  async function submitReject(e: FormEvent, recId: string) {
    e.preventDefault();
    if (!rejectReason.trim()) return;
    await onReject(recId, rejectReason.trim());
    setRejectingId(null);
    setRejectReason("");
  }

  return (
    <aside
      aria-label="Queue"
      className={`flex w-full flex-col overflow-hidden rounded-xl border border-[var(--cmd-border-strong)] bg-[color-mix(in_srgb,var(--cmd-surface)_95%,transparent)] shadow-2xl backdrop-blur-md lg:absolute lg:top-4 lg:right-4 lg:z-20 lg:w-[440px] ${
        mockMode ? "lg:bottom-[44px]" : "lg:bottom-4"
      }`}
    >
      {/* Tabs */}
      <div className="flex border-b border-[var(--cmd-border)]" role="tablist">
        {(
          [
            { id: "decisions", label: "Decisions", count: pendingRecs.length },
            { id: "alerts", label: "Alerts", count: sentAlerts.length },
            { id: "activity", label: "Activity", count: null },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`cmd-tabpanel-${t.id}`}
              onClick={() => onTabChange(t.id)}
              className={`flex h-12 flex-1 cursor-pointer items-center justify-center gap-2 border-0 border-b-2 bg-transparent text-[14px] transition-colors ${
                active
                  ? "font-semibold text-console-on-surface"
                  : "border-transparent font-medium text-console-on-surface-variant hover:text-console-on-surface"
              }`}
              style={active ? { borderBottomColor: "var(--acc)" } : undefined}
            >
              <span>{t.label}</span>
              {t.count !== null && (
                <span
                  className="inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[12px] font-semibold"
                  style={
                    active
                      ? { background: "var(--acc)", color: "var(--acc-ink)" }
                      : {
                          background: "var(--cmd-border)",
                          color: "var(--color-console-on-surface-variant)",
                        }
                  }
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab panels */}
      {tab === "decisions" && (
        <div
          id="cmd-tabpanel-decisions"
          role="tabpanel"
          className="flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          {/* Up to 4 compact rows */}
          <div className="flex flex-col gap-2 px-3 pt-3">
            {visibleQueue.length === 0 ? (
              <div className="rounded-[10px] border border-[var(--cmd-border)] bg-[var(--cmd-surface-elevated)] px-3 py-4 text-[13px] text-console-on-surface-variant">
                No recommendations yet.
              </div>
            ) : (
              visibleQueue.map((rec) => {
                const isSel = selected?.rec_id === rec.rec_id;
                const sev = severityClass(rec.severity);
                return (
                  <button
                    key={rec.rec_id}
                    type="button"
                    onClick={() => {
                      onSelectRec(rec.rec_id);
                      setRejectingId(null);
                    }}
                    className={`flex h-[52px] w-full cursor-pointer items-center gap-2.5 rounded-[10px] border px-3 text-left transition-colors ${
                      isSel
                        ? "bg-[var(--cmd-surface-selected)]"
                        : "border-[var(--cmd-border)] bg-[var(--cmd-surface-elevated)] hover:bg-[var(--cmd-surface-card)]"
                    }`}
                    style={isSel ? { borderColor: "var(--acc)" } : undefined}
                  >
                    <SeverityBadge level={sev} compact />
                    <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-console-on-surface">
                      {rec.title ?? rec.action}
                    </span>
                    <StatusPill status={rec.status} />
                  </button>
                );
              })
            )}
          </div>

          {/* Selected detail card */}
          {selected && (
            <div className="m-3 flex flex-1 flex-col rounded-[10px] border border-[var(--cmd-border)] bg-[var(--cmd-surface-card)] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-console-data-tabular text-[12px] tracking-[0.12em] text-console-on-surface-variant">
                  {selected.agent_id} · {selected.kind ?? "RECOMMENDATION"}
                </span>
                <SeverityBadge level={severityClass(selected.severity)} />
              </div>

              <h2 className="mt-2 text-[20px] leading-[28px] font-semibold text-console-on-surface">
                {selected.title ?? selected.action}
              </h2>

              <p className="mt-1.5 text-[14px] leading-[21px] text-console-on-surface-variant">
                {selected.summary || selected.rationale}
              </p>

              <div className="mt-3 flex items-center gap-3">
                <span className="font-console-data-tabular text-[12px] tracking-[0.12em] text-console-outline">
                  CONFIDENCE
                </span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--cmd-border)]">
                  <div
                    className="h-full transition-[width] duration-300"
                    style={{
                      width: `${Math.max(0, Math.min(1, selected.confidence)) * 100}%`,
                      background: "var(--acc)",
                    }}
                  />
                </div>
                <b className="font-console-data-tabular text-[14px] text-console-on-surface">
                  {selected.confidence.toFixed(2)}
                </b>
              </div>

              {(selected.evidenceItems?.length || selected.evidence.length > 0) && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="font-console-data-tabular text-[12px] tracking-[0.12em] text-console-outline">
                    EVIDENCE
                  </span>
                  {(selected.evidenceItems ??
                    selected.evidence.map((e) => ({ id: e, label: e }))
                  ).map((ev) => (
                    <span
                      key={ev.id}
                      className="inline-block rounded-md border border-[var(--cmd-border-strong)] px-2.5 py-0.5 text-[13px] text-console-on-surface-variant"
                    >
                      {ev.label}
                    </span>
                  ))}
                </div>
              )}

              <div className="mt-3 text-[13px] leading-[19px] text-console-outline">
                Alert goes to:{" "}
                <span className="text-console-on-surface">
                  {selected.recipients && selected.recipients.length > 0
                    ? selected.recipients.map((r) => r.name).join(", ")
                    : "No target agency assigned"}
                </span>
              </div>

              {actionError && (
                <div
                  role="alert"
                  className="mt-3 rounded-lg border px-3 py-2 text-[13px]"
                  style={{
                    borderColor: "color-mix(in srgb, var(--sev-critical) 55%, transparent)",
                    background: "color-mix(in srgb, var(--sev-critical) 12%, transparent)",
                    color: "var(--sev-critical)",
                  }}
                >
                  {actionError}
                </div>
              )}

              <div className="mt-auto pt-4">
                {!canDecide ? (
                  <div
                    role="note"
                    className="rounded-lg border border-[var(--cmd-border)] bg-[var(--cmd-surface-elevated)] px-3.5 py-2.5 text-[13px] text-console-on-surface-variant"
                  >
                    Only operators can decide
                  </div>
                ) : selected.status === "pending" ? (
                  rejectingId === selected.rec_id ? (
                    <form
                      onSubmit={(e) => submitReject(e, selected.rec_id)}
                      className="flex flex-col gap-2"
                    >
                      <label className="text-[12px] font-medium text-console-on-surface-variant">
                        Rejection reason (required)
                        <input
                          type="text"
                          required
                          autoFocus
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Explain why this recommendation is rejected"
                          className="mt-1 w-full rounded-lg border border-[var(--cmd-border-strong)] bg-[var(--cmd-surface-elevated)] px-3 py-2 text-[14px] text-console-on-surface placeholder:text-console-outline focus:border-[var(--acc)] focus:outline-none"
                        />
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={!rejectReason.trim() || busyRecId === selected.rec_id}
                          className="h-10 flex-1 cursor-pointer rounded-lg border-0 px-3 text-[14px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                          style={{
                            background: "var(--sev-critical)",
                            color: "#ffffff",
                          }}
                        >
                          {busyRecId === selected.rec_id ? "Rejecting…" : "Confirm reject"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(null);
                            setRejectReason("");
                          }}
                          className="h-10 cursor-pointer rounded-lg border border-[var(--cmd-border-strong)] bg-transparent px-4 text-[14px] font-semibold text-console-on-surface hover:bg-[var(--cmd-surface-elevated)]"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex gap-2.5">
                      <button
                        type="button"
                        disabled={busyRecId === selected.rec_id}
                        onClick={() => onApprove(selected.rec_id)}
                        className="h-[46px] flex-1 cursor-pointer rounded-lg border-0 text-[15px] font-semibold transition-opacity hover:opacity-95 disabled:opacity-60"
                        style={{ background: "var(--acc)", color: "var(--acc-ink)" }}
                      >
                        {busyRecId === selected.rec_id ? "Saving…" : "Approve"}
                      </button>
                      <button
                        type="button"
                        disabled={busyRecId === selected.rec_id}
                        onClick={() => {
                          setRejectingId(selected.rec_id);
                          setRejectReason("");
                        }}
                        className="h-[46px] flex-1 cursor-pointer rounded-lg border border-[var(--cmd-border-strong)] bg-transparent text-[15px] font-semibold text-console-on-surface transition-colors hover:bg-[var(--cmd-surface-elevated)] disabled:opacity-60"
                      >
                        Reject
                      </button>
                    </div>
                  )
                ) : selected.status === "approved" ? (
                  <div
                    className="rounded-lg border px-3.5 py-3 text-[14px] leading-[20px]"
                    style={{
                      borderColor: "color-mix(in srgb, var(--sev-low) 55%, transparent)",
                      background: "color-mix(in srgb, var(--sev-low) 12%, transparent)",
                      color: "var(--sev-low)",
                    }}
                  >
                    <div>
                      Approved by {selected.decided_by || user.name || user.username}
                      {selected.decided_at ? ` at ${formatClockTime(selected.decided_at)}` : ""}. The alert is on its way.
                    </div>
                    {undoSecondsLeft > 0 && (
                      <div className="mt-1.5">
                        <button
                          type="button"
                          disabled={busyRecId === selected.rec_id}
                          onClick={() => onUndo(selected.rec_id)}
                          className="cursor-pointer border-0 bg-transparent p-0 text-[14px] font-semibold underline-offset-2 hover:underline"
                          style={{ color: "var(--acc)" }}
                        >
                          Undo ({undoSecondsLeft}s)
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    className="rounded-lg border px-3.5 py-3 text-[14px] leading-[20px]"
                    style={{
                      borderColor: "color-mix(in srgb, var(--sev-critical) 55%, transparent)",
                      background: "color-mix(in srgb, var(--sev-critical) 12%, transparent)",
                      color: "var(--sev-critical)",
                    }}
                  >
                    <div>
                      Rejected by {selected.decided_by || user.name || user.username}
                      {selected.decided_at ? ` at ${formatClockTime(selected.decided_at)}` : ""}.{" "}
                      {selected.reject_reason
                        ? `Reason: ${selected.reject_reason}`
                        : "The agent will be told why."}
                    </div>
                    {undoSecondsLeft > 0 && (
                      <div className="mt-1.5">
                        <button
                          type="button"
                          disabled={busyRecId === selected.rec_id}
                          onClick={() => onUndo(selected.rec_id)}
                          className="cursor-pointer border-0 bg-transparent p-0 text-[14px] font-semibold underline-offset-2 hover:underline"
                          style={{ color: "var(--acc)" }}
                        >
                          Undo ({undoSecondsLeft}s)
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "alerts" && (
        <div
          id="cmd-tabpanel-alerts"
          role="tabpanel"
          className="flex-1 overflow-y-auto px-4 py-2"
        >
          {sentAlerts.length === 0 ? (
            <div className="py-6 text-[14px] text-console-on-surface-variant">
              No alerts sent yet.
            </div>
          ) : (
            sentAlerts.map((alert) => {
              const meta = SEVERITY_META[severityClass(alert.severity)];
              return (
                <div
                  key={alert.id}
                  className="flex gap-3 border-b border-[var(--cmd-border)] py-2.5 text-[14px] leading-5"
                >
                  <span className="w-4 shrink-0" style={{ color: meta.color }} aria-hidden="true">
                    {meta.shape}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-console-on-surface">
                      {alert.recipient}
                    </div>
                    <div className="text-[13px] text-console-on-surface-variant">
                      {alert.message}
                    </div>
                  </div>
                  <span className="shrink-0 font-console-data-tabular text-[12px] text-console-outline">
                    {formatClockTime(alert.created_at)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === "activity" && (
        <div
          id="cmd-tabpanel-activity"
          role="tabpanel"
          className="flex-1 overflow-y-auto px-4 py-2"
        >
          {activityLog.length === 0 ? (
            <div className="py-6 text-[14px] text-console-on-surface-variant">
              No recent activity.
            </div>
          ) : (
            activityLog.map((entry) => (
              <div
                key={entry.id}
                className="flex gap-3 border-b border-[var(--cmd-border)] py-2.5 text-[14px] leading-5"
              >
                <span className="w-11 shrink-0 font-console-data-tabular text-[12px] text-console-outline">
                  {formatClockTime(entry.timestamp)}
                </span>
                <div className="min-w-0 flex-1 text-console-on-surface-variant">
                  {entry.text}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Panel Footer */}
      <div className="flex h-[46px] shrink-0 items-center justify-between border-t border-[var(--cmd-border)] px-4 text-[14px]">
        <button
          type="button"
          onClick={onOpenDrawer}
          className="cursor-pointer border-0 bg-transparent p-0 text-[14px] font-semibold hover:underline"
          style={{ color: "var(--acc)" }}
        >
          Show all in table ↓
        </button>
        {canSeeDemoTools && (
          <button
            type="button"
            onClick={onToggleDemoTools}
            aria-expanded={demoToolsOpen}
            className="cursor-pointer border-0 bg-transparent p-0 font-console-data-tabular text-[12px] tracking-[0.12em] text-console-outline hover:text-console-on-surface"
          >
            DEMO TOOLS {demoToolsOpen ? "▾" : "▸"}
          </button>
        )}
      </div>
    </aside>
  );
}
