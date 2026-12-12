"use client";

import type { RefObject } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import type {
  CurrentUser,
  EvidenceEntry,
  Recommendation,
  TrailEntry,
} from "@/lib/types";
import {
  SEVERITY_COLOR,
  SEVERITY_GLYPH,
  SEVERITY_LABEL,
  severityClass,
} from "./SeverityBadge";
import { formatAlertIst } from "./AlertDetailPanel";

export interface GraceDecisionState {
  rec: Recommendation;
  action: "approve" | "reject";
  secondsLeft: number;
  reason?: string;
}

function EvidenceSourceIcon({ source }: { source?: string }) {
  const s = (source ?? "").toLowerCase();
  if (s.includes("usgs")) {
    return (
      <span
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] border-[1.33px]"
        style={{
          color: "var(--ar-src-usgs)",
          borderColor: "var(--ar-src-usgs)",
          background: "var(--ar-src-usgs-bg)",
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12h4l2-6 3 12 3-9 2 3h6" />
        </svg>
      </span>
    );
  }
  if (s.includes("gdacs")) {
    return (
      <span
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] border-[1.33px]"
        style={{
          color: "var(--ar-src-gdacs)",
          borderColor: "var(--ar-src-gdacs)",
          background: "var(--ar-src-gdacs-bg)",
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3a9 9 0 0 1 9 9M12 7a5 5 0 0 1 5 5" />
        </svg>
      </span>
    );
  }
  return (
    <span
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] border-[1.33px]"
      style={{
        color: "var(--ar-src-meteo)",
        borderColor: "var(--ar-src-meteo)",
        background: "var(--ar-src-meteo-bg)",
      }}
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M7 18h10a4 4 0 0 0 0-8 5 5 0 0 0-9.6-1.2A4.5 4.5 0 0 0 7 18z" />
      </svg>
    </span>
  );
}

function normalizeEvidence(rec: Recommendation): EvidenceEntry[] {
  if (rec.evidence_items && rec.evidence_items.length > 0) return rec.evidence_items;
  return rec.evidence.map((id, idx) => ({
    id,
    label: id,
    source: idx === 0 ? "USGS" : "Telemetry",
  }));
}

function formatResourcesUsed(raw: Recommendation["resources_used"]): string {
  if (!raw) return "Standard response team allocation";
  if (Array.isArray(raw)) return raw.join(" · ") || "None";
  return raw;
}

/** Middle detail card + right decision/notify/trail stack (desktop 2-col, mobile full sheet). */
export default function RecommendationDetailPanel({
  rec,
  trail,
  loadingTrail,
  userRole,
  reason,
  onReasonChange,
  reasonRef,
  submitting,
  actionError,
  grace,
  onApprove,
  onReject,
  onUndo,
  onBack,
}: {
  rec: Recommendation;
  trail: TrailEntry[];
  loadingTrail: boolean;
  userRole: CurrentUser["role"];
  reason: string;
  onReasonChange: (v: string) => void;
  reasonRef: RefObject<HTMLTextAreaElement | null>;
  submitting: boolean;
  actionError: string | null;
  grace: GraceDecisionState | null;
  onApprove: () => void;
  onReject: () => void;
  onUndo: () => void;
  onBack?: () => void;
}) {
  const sevClass = severityClass(rec.severity);
  const sevColor = SEVERITY_COLOR[sevClass];
  const confPct = Math.round(Math.max(0, Math.min(1, rec.confidence)) * 100);
  const sevBarPct = Math.round(Math.max(0, Math.min(1, rec.severity)) * 100);
  const evidence = normalizeEvidence(rec);
  const incCode = rec.incident_code ?? rec.incident_id;
  const headerMeta = rec.source_summary ? `${incCode} · ${rec.source_summary}` : incCode;

  const isViewer = userRole === "viewer";
  const activeGrace = grace && grace.rec.rec_id === rec.rec_id ? grace : null;
  const rejectReady = reason.trim().length >= 3 && !submitting;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      {onBack && (
        <div className="lg:hidden">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-lg border border-(--ar-subtle-border) px-3 py-1.5 text-[12px] font-semibold text-(--ar-body-soft) hover:text-console-on-surface"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
            Back to queue
          </button>
        </div>
      )}

      {/* Middle explanation card */}
      <section
        aria-label="Recommendation rationale and evidence"
        className="flex min-h-0 flex-col gap-[18px] overflow-y-auto rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) p-6"
      >
        <div>
          <div className="flex flex-wrap items-center gap-[10px]">
            {rec.status === "pending" && !activeGrace ? (
              <span className="inline-flex h-[22px] items-center rounded-full bg-(--ar-pill-active-bg) px-2 text-[11px] font-semibold text-console-primary">
                Awaiting your decision
              </span>
            ) : rec.status === "approved" || activeGrace?.action === "approve" ? (
              <span className="inline-flex h-[22px] items-center rounded-full bg-(--ar-ok-bg) px-2 text-[11px] font-semibold text-(--ar-ok-fg)">
                Approved
              </span>
            ) : (
              <span className="inline-flex h-[22px] items-center rounded-full bg-(--ar-err-bg) px-2 text-[11px] font-semibold text-(--ar-err-fg)">
                Rejected
              </span>
            )}
            <span className="font-mono text-[12px] text-(--ar-muted)">{headerMeta}</span>
          </div>
          <h2 className="mt-[10px] text-[22px] font-semibold leading-[28px] text-console-on-surface">
            {rec.title ?? rec.action}
          </h2>
        </div>

        {/* Confidence & Severity bars */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
                CONFIDENCE
              </span>
              <span className="font-mono text-[13px] font-semibold text-console-on-surface">
                {confPct}%
              </span>
            </div>
            <div className="h-[6px] overflow-hidden rounded-[3px] bg-(--ar-card-border)">
              <div
                className="h-full rounded-[3px] bg-(--ar-btn-primary-bg)"
                style={{ width: `${confPct}%` }}
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
                SEVERITY
              </span>
              <span
                className="font-mono text-[13px] font-semibold"
                style={{ color: sevColor }}
              >
                {rec.severity.toFixed(2)} · {SEVERITY_GLYPH[sevClass]}{" "}
                {SEVERITY_LABEL[sevClass].toUpperCase()}
              </span>
            </div>
            <div className="h-[6px] overflow-hidden rounded-[3px] bg-(--ar-card-border)">
              <div
                className="h-full rounded-[3px]"
                style={{ width: `${sevBarPct}%`, background: sevColor }}
              />
            </div>
          </div>
        </div>

        {/* Rationale */}
        <div>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
            WHY THIS RECOMMENDATION
          </div>
          <p className="m-0 text-[14px] leading-[22px] text-(--ar-body-text)">
            {rec.rationale}
          </p>
        </div>

        {/* Evidence */}
        <div>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
            EVIDENCE ({evidence.length})
          </div>
          <div className="flex flex-col gap-2">
            {evidence.map((ev, i) => (
              <div
                key={ev.id ?? `${ev.label}-${i}`}
                className="flex items-center gap-3 rounded-[10px] border border-(--ar-card-border) bg-(--ar-card-nested) px-3 py-[10px]"
              >
                <EvidenceSourceIcon source={ev.source} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-bold leading-[18px] text-console-on-surface">
                    {ev.label}
                  </div>
                  <div className="text-[12px] leading-[18px] text-(--ar-muted)">
                    {[ev.source ?? "Telemetry", ev.observed_at].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {typeof ev.weight === "number" && (
                  <span className="shrink-0 font-mono text-[12px] text-(--ar-muted)">
                    {ev.weight.toFixed(1)} weight
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Resources & Alternative */}
        <div className="grid grid-cols-1 gap-[14px] sm:grid-cols-2">
          <div className="rounded-[10px] border border-(--ar-card-border) p-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
              RESOURCES USED
            </div>
            <div className="mt-1 text-[13px] leading-[18px] text-console-on-surface">
              {formatResourcesUsed(rec.resources_used)}
            </div>
          </div>
          <div className="rounded-[10px] border border-(--ar-card-border) p-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
              ALTERNATIVE CONSIDERED
            </div>
            <div className="mt-1 text-[13px] leading-[18px] text-console-on-surface">
              {rec.alternatives ?? "No delayed alternative recorded."}
            </div>
          </div>
        </div>
      </section>

      {/* Right sidebar cards */}
      <aside
        aria-label="Decision and notifications"
        className="flex min-h-0 flex-col gap-[14px] overflow-y-auto"
      >
        {/* Decision card */}
        <div className="rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) p-4">
          <div className="mb-[10px] text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
            YOUR DECISION
          </div>

          {activeGrace ? (
            <div className="space-y-3">
              <div
                role="status"
                className={`rounded-[8px] border px-3 py-2.5 text-[13px] font-semibold ${
                  activeGrace.action === "approve"
                    ? "border-(--ar-ok-fg)/30 bg-(--ar-ok-bg) text-(--ar-ok-fg)"
                    : "border-(--ar-warn-border) bg-(--ar-warn-bg) text-(--ar-warn-fg)"
                }`}
              >
                {activeGrace.action === "approve"
                  ? activeGrace.secondsLeft > 0
                    ? `Approved. Alerts go out in ${activeGrace.secondsLeft} s`
                    : "Alerts sent"
                  : activeGrace.secondsLeft > 0
                    ? `Rejected. Decision saves in ${activeGrace.secondsLeft} s`
                    : "Rejection logged"}
              </div>
              {activeGrace.reason && (
                <div className="text-[12px] text-(--ar-muted)">
                  Reason: {activeGrace.reason}
                </div>
              )}
              {activeGrace.secondsLeft > 0 && (
                <>
                  <div className="h-1.5 overflow-hidden rounded-full bg-(--ar-card-border)">
                    <div
                      className="h-full rounded-full bg-console-primary transition-[width] duration-300"
                      style={{ width: `${(activeGrace.secondsLeft / 60) * 100}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={onUndo}
                    disabled={submitting}
                    className="flex h-[38px] w-full cursor-pointer items-center justify-center rounded-[8px] border border-(--ar-subtle-border) bg-transparent text-[13px] font-semibold text-console-on-surface hover:bg-console-surface-container/60 disabled:opacity-50"
                  >
                    Undo
                  </button>
                </>
              )}
            </div>
          ) : rec.status === "pending" ? (
            isViewer ? (
              <div className="rounded-[8px] border border-(--ar-card-border) bg-(--ar-card-nested) px-3 py-4 text-center text-[13px] font-medium text-(--ar-muted)">
                Only operators can decide
              </div>
            ) : (
              <div>
                <button
                  type="button"
                  onClick={onApprove}
                  disabled={submitting}
                  className="flex h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-(--ar-btn-primary-bg) bg-(--ar-btn-primary-bg) text-[13px] font-semibold text-(--ar-btn-primary-fg) transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                  Approve and notify agencies
                </button>

                <button
                  type="button"
                  onClick={onReject}
                  disabled={!rejectReady}
                  className="mt-[10px] flex h-[40px] w-full cursor-pointer items-center justify-center rounded-[8px] border border-(--ar-err-border) bg-transparent text-[13px] font-semibold text-(--ar-err-fg) transition-colors hover:bg-(--ar-err-bg) disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Reject
                </button>

                <label
                  htmlFor="reject-reason-input"
                  className="mb-[6px] mt-[14px] block text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)"
                >
                  REASON (REQUIRED TO REJECT)
                </label>
                <textarea
                  ref={reasonRef}
                  id="reject-reason-input"
                  value={reason}
                  onChange={(e) => onReasonChange(e.target.value)}
                  placeholder="Tell the agents why…"
                  className="h-[72px] w-full resize-none rounded-[8px] border border-(--ar-subtle-border) bg-transparent p-[10px] text-[13px] text-console-on-surface placeholder:text-(--ar-muted) focus:border-(--ar-selected-border) focus:outline-none"
                />
                {reason.length > 0 && reason.trim().length < 3 && (
                  <div className="mt-1 text-[11px] text-(--ar-muted)">
                    Type at least 3 characters to reject.
                  </div>
                )}
                {actionError && (
                  <div
                    role="alert"
                    className="mt-2 rounded-[8px] border border-(--ar-err-border) bg-(--ar-err-bg) px-3 py-2 text-[12px] text-(--ar-err-fg)"
                  >
                    {actionError}
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="space-y-2 text-[13px]">
              <div className="flex items-center justify-between">
                <span className="text-(--ar-muted)">Decision</span>
                <span
                  className={`inline-flex rounded-[6px] px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    rec.status === "approved"
                      ? "bg-(--ar-ok-bg) text-(--ar-ok-fg)"
                      : "bg-(--ar-err-bg) text-(--ar-err-fg)"
                  }`}
                >
                  {rec.status.toUpperCase()}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-(--ar-muted)">By</span>
                <span className="truncate font-medium text-console-on-surface">
                  {rec.decided_by ?? "Operator"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-(--ar-muted)">When</span>
                <span className="font-mono text-[12px] text-(--ar-body-soft)">
                  {formatAlertIst(rec.decided_at ?? rec.created_at)}
                </span>
              </div>
              {rec.reject_reason && (
                <div className="mt-2 rounded-[8px] border border-(--ar-card-border) bg-(--ar-card-nested) p-2.5 text-[12px] text-(--ar-body-text)">
                  <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
                    Reason
                  </div>
                  {rec.reject_reason}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Will notify */}
        <div className="rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) p-4">
          <div className="mb-[10px] text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
            WILL NOTIFY
          </div>
          {(rec.recipients ?? []).length === 0 ? (
            <div className="text-[12px] text-(--ar-muted)">No external agency recipients</div>
          ) : (
            <div className="flex flex-col gap-2">
              {(rec.recipients ?? []).map((r, idx) => (
                <div
                  key={r.id ?? `${r.name}-${idx}`}
                  className="flex items-center justify-between gap-2 text-[13px] leading-[18px]"
                >
                  <span className="text-console-on-surface">{r.name}</span>
                  <span className="shrink-0 font-mono text-[11px] text-(--ar-muted)">
                    {r.channel ?? "email"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Audit trail */}
        <div className="rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) p-4">
          <div className="mb-[10px] text-[11px] font-semibold uppercase tracking-[0.08em] text-(--ar-muted)">
            AUDIT TRAIL
          </div>
          {loadingTrail ? (
            <div className="space-y-1.5" aria-busy="true">
              <div className="h-4 w-3/4 rounded bg-console-surface-container motion-safe:animate-pulse" />
              <div className="h-4 w-2/3 rounded bg-console-surface-container motion-safe:animate-pulse" />
            </div>
          ) : (
            <div className="space-y-0.5 text-[13px] leading-[22px] text-(--ar-muted)">
              {trail.map((t, idx) => (
                <div key={t.id ?? `${t.time}-${idx}`}>
                  {t.time} {t.label}
                </div>
              ))}
              {rec.status === "pending" && !activeGrace && (
                <div className="font-semibold text-console-primary">
                  Now: waiting for operator
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
