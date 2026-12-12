"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  approveRecommendation,
  fetchRecommendationCounts,
  fetchRecommendations,
  fetchRecommendationTrail,
  rejectRecommendation,
  undoRecommendation,
} from "@/lib/api";
import { useOperationsData } from "@/lib/operations-context";
import type { Recommendation, RecommendationCounts, TrailEntry } from "@/lib/types";
import SeverityBadge, { severityClass } from "./SeverityBadge";
import RecommendationDetailPanel, { type GraceDecisionState } from "./RecommendationDetailPanel";

type RecTab = "pending" | "approved" | "rejected";
const TABS: { id: RecTab; label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
];

function shortAge(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "now";
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (mins < 1) return "now";
  if (mins < 60) return `${mins} min`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h`;
  const days = Math.round(hrs / 24);
  return `${days} d`;
}

export default function RecommendationsPage() {
  const { token, user } = useAuth();
  const { ingestRecommendations, lastWsEventAt } = useOperationsData();
  const searchParams = useSearchParams();
  const initialIdParam = searchParams.get("id");

  const [tab, setTab] = useState<RecTab>("pending");
  const [items, setItems] = useState<Recommendation[]>([]);
  const [counts, setCounts] = useState<RecommendationCounts>({
    pending: 0,
    approved: 0,
    rejected: 0,
  });
  const [selectedId, setSelectedId] = useState<string | null>(initialIdParam);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);

  const [trail, setTrail] = useState<TrailEntry[]>([]);
  const [loadingTrail, setLoadingTrail] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [grace, setGrace] = useState<GraceDecisionState | null>(null);

  const desktopReasonRef = useRef<HTMLTextAreaElement | null>(null);
  const mobileReasonRef = useRef<HTMLTextAreaElement | null>(null);
  const firstLoadRef = useRef(false);

  const loadTab = useCallback(
    async () => {
      if (!user) return;
      try {
        const [rows, nextCounts] = await Promise.all([
          fetchRecommendations(token, tab),
          fetchRecommendationCounts(token),
        ]);
        firstLoadRef.current = true;
        setLoadError(null);
        setItems(rows);
        setCounts(nextCounts);
        setSelectedId((prev) => {
          if (prev && rows.some((r) => r.rec_id === prev)) return prev;
          if (grace && rows.some((r) => r.rec_id === grace.rec.rec_id)) return prev;
          return rows[0]?.rec_id ?? null;
        });
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Could not load recommendations.");
      } finally {
        setLoading(false);
      }
    },
    [user, token, tab, grace]
  );

  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      if (active) void loadTab();
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, token, tab]);

  // Refresh in place on live WebSocket alerts (skipped in mock mode).
  useEffect(() => {
    if (!firstLoadRef.current) return;
    let active = true;
    const t = setTimeout(() => {
      if (active) void loadTab();
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastWsEventAt]);

  // Keep the item held in grace visible inside Pending queue until countdown ends / user navigates away / Undo.
  const queueItems = useMemo(() => {
    if (tab !== "pending" || !grace) return items;
    if (items.some((r) => r.rec_id === grace.rec.rec_id)) return items;
    return [grace.rec, ...items];
  }, [items, tab, grace]);

  const selectedRec = useMemo(
    () =>
      queueItems.find((r) => r.rec_id === selectedId) ??
      (grace && selectedId === grace.rec.rec_id ? grace.rec : null) ??
      queueItems[0] ??
      null,
    [queueItems, selectedId, grace]
  );

  useEffect(() => {
    if (!selectedRec) return;
    let cancelled = false;
    fetchRecommendationTrail(token, selectedRec.rec_id)
      .then((rows) => {
        if (!cancelled) {
          setTrail(rows);
          setLoadingTrail(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTrail([]);
          setLoadingTrail(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, selectedRec]);

  // Live 60s countdown tick when a decision is in its grace window.
  useEffect(() => {
    if (!grace || grace.secondsLeft <= 0) return;
    const id = setInterval(() => {
      setGrace((prev) => {
        if (!prev) return null;
        if (prev.secondsLeft <= 1) return { ...prev, secondsLeft: 0 };
        return { ...prev, secondsLeft: prev.secondsLeft - 1 };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [grace]);

  const handleApprove = useCallback(async () => {
    if (!selectedRec || selectedRec.status !== "pending" || submitting) return;
    if (user?.role === "viewer") return;
    setSubmitting(true);
    setActionError(null);
    try {
      const updated = await approveRecommendation(token, selectedRec.rec_id);
      ingestRecommendations([updated]);
      setGrace({ rec: updated, action: "approve", secondsLeft: 60 });
      setReason("");
      setSelectedId(updated.rec_id);
      const [rows, nextCounts] = await Promise.all([
        fetchRecommendations(token, tab),
        fetchRecommendationCounts(token),
      ]);
      setItems(rows);
      setCounts(nextCounts);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not approve recommendation.");
    } finally {
      setSubmitting(false);
    }
  }, [selectedRec, submitting, user, token, tab, ingestRecommendations]);

  const handleReject = useCallback(async () => {
    if (!selectedRec || selectedRec.status !== "pending" || submitting) return;
    if (user?.role === "viewer") return;
    if (reason.trim().length < 3) return;
    setSubmitting(true);
    setActionError(null);
    try {
      const trimmed = reason.trim();
      const updated = await rejectRecommendation(token, selectedRec.rec_id, trimmed);
      ingestRecommendations([updated]);
      setGrace({ rec: updated, action: "reject", secondsLeft: 60, reason: trimmed });
      setReason("");
      setSelectedId(updated.rec_id);
      const [rows, nextCounts] = await Promise.all([
        fetchRecommendations(token, tab),
        fetchRecommendationCounts(token),
      ]);
      setItems(rows);
      setCounts(nextCounts);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not reject recommendation.");
    } finally {
      setSubmitting(false);
    }
  }, [selectedRec, submitting, user, reason, token, tab, ingestRecommendations]);

  const handleUndo = useCallback(async () => {
    if (!grace || submitting) return;
    setSubmitting(true);
    setActionError(null);
    try {
      const restored = await undoRecommendation(token, grace.rec.rec_id);
      ingestRecommendations([restored]);
      setGrace(null);
      setSelectedId(restored.rec_id);
      const [rows, nextCounts] = await Promise.all([
        fetchRecommendations(token, tab),
        fetchRecommendationCounts(token),
      ]);
      setItems(rows);
      setCounts(nextCounts);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Undo window expired or failed.");
    } finally {
      setSubmitting(false);
    }
  }, [grace, submitting, token, tab, ingestRecommendations]);

  // Keyboard shortcuts: J/K to step through queue, A to approve, R to focus reject reason.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const k = e.key.toLowerCase();
      if (k === "j" && queueItems.length > 0) {
        e.preventDefault();
        const curIdx = queueItems.findIndex((r) => r.rec_id === selectedRec?.rec_id);
        const nextIdx = Math.min(queueItems.length - 1, Math.max(0, curIdx + 1));
        setSelectedId(queueItems[nextIdx].rec_id);
        setActionError(null);
      } else if (k === "k" && queueItems.length > 0) {
        e.preventDefault();
        const curIdx = queueItems.findIndex((r) => r.rec_id === selectedRec?.rec_id);
        const prevIdx = Math.max(0, curIdx === -1 ? 0 : curIdx - 1);
        setSelectedId(queueItems[prevIdx].rec_id);
        setActionError(null);
      } else if (k === "r" && selectedRec?.status === "pending" && user?.role !== "viewer") {
        e.preventDefault();
        (mobileSheetOpen ? mobileReasonRef.current : desktopReasonRef.current)?.focus();
      } else if (k === "a" && selectedRec?.status === "pending" && user?.role !== "viewer") {
        e.preventDefault();
        void handleApprove();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [queueItems, selectedRec, user, handleApprove, mobileSheetOpen]);

  const userRole = user?.role ?? "viewer";

  return (
    <div className="flex h-full flex-col overflow-hidden bg-console-surface text-console-on-surface">
      {/* Header */}
      <header className="flex min-h-[64px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-(--ar-card-border) px-4 py-2 lg:h-[64px] lg:px-7 lg:py-0">
        <h1 className="text-[20px] font-semibold leading-[26px] text-console-on-surface">
          Recommendations
        </h1>

        <div
          role="tablist"
          aria-label="Recommendation status"
          className="flex flex-wrap items-center gap-2"
        >
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setTab(t.id);
                  setGrace(null);
                  setActionError(null);
                  setMobileSheetOpen(false);
                }}
                className={`inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[12px] font-semibold transition-colors ${
                  active
                    ? "border-(--ar-selected-border) bg-(--ar-pill-active-bg) text-console-primary"
                    : "border-(--ar-subtle-border) bg-transparent text-(--ar-body-soft) hover:bg-console-surface-container/60"
                }`}
              >
                <span>{t.label}</span>
                <span className="font-mono text-[11px]">{counts[t.id]}</span>
              </button>
            );
          })}
        </div>
      </header>

      {loadError && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-[10px] border border-(--ar-err-border) bg-(--ar-err-bg) px-4 py-2.5 text-[13px] text-(--ar-err-fg) lg:mx-7"
        >
          <span>Failed to load recommendations: {loadError}</span>
          <button
            type="button"
            onClick={() => void loadTab()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-(--ar-err-border) px-2.5 py-1 text-[12px] font-semibold hover:opacity-90"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Retry
          </button>
        </div>
      )}

      {/* 3-column workspace */}
      <div className="relative grid min-h-0 flex-1 grid-cols-1 gap-5 px-4 pb-8 pt-5 lg:grid-cols-[340px_minmax(0,1fr)] lg:px-7">
        {/* Left Queue */}
        <section aria-label="Recommendations queue" className="flex min-h-0 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-[10px] overflow-y-auto pr-1 [scrollbar-color:var(--ar-subtle-border)_transparent] [scrollbar-width:thin]">
            {loading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  aria-hidden="true"
                  className="space-y-2 rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) p-[14px] motion-safe:animate-pulse"
                >
                  <div className="h-3 w-28 rounded bg-console-surface-container" />
                  <div className="h-4 w-5/6 rounded bg-console-surface-container" />
                  <div className="h-3 w-24 rounded bg-console-surface-container" />
                </div>
              ))
            ) : queueItems.length === 0 ? (
              <div className="rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) px-4 py-8 text-center text-[13px] text-(--ar-muted)">
                {tab === "pending"
                  ? "Nothing waiting for a decision"
                  : `No ${tab} recommendations`}
              </div>
            ) : (
              queueItems.map((rec) => {
                const isSelected = selectedRec?.rec_id === rec.rec_id;
                const incCode = rec.incident_code ?? rec.incident_id;
                const confPct = Math.round(Math.max(0, Math.min(1, rec.confidence)) * 100);
                return (
                  <button
                    key={rec.rec_id}
                    type="button"
                    onClick={() => {
                      if (grace && grace.rec.rec_id !== rec.rec_id) {
                        setGrace(null);
                      }
                      setSelectedId(rec.rec_id);
                      setActionError(null);
                      setReason("");
                      setMobileSheetOpen(true);
                    }}
                    aria-current={isSelected ? "true" : undefined}
                    className={`w-full cursor-pointer rounded-[12px] border p-[14px] text-left transition-colors ${
                      isSelected
                        ? "border-(--ar-selected-border) bg-(--ar-selected-bg)"
                        : "border-(--ar-card-border) bg-(--ar-card-bg) hover:border-(--ar-subtle-border)"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <SeverityBadge level={severityClass(rec.severity)} inline suffix={incCode} />
                      <span className="shrink-0 font-mono text-[11px] text-(--ar-muted)">
                        {shortAge(rec.created_at)}
                      </span>
                    </div>
                    <div className="mt-1 text-[14px] font-semibold leading-[20px] text-console-on-surface">
                      {rec.action || rec.title}
                    </div>
                    <div className="mt-0.5 text-[12px] text-(--ar-muted)">
                      Confidence {confPct}%
                      {rec.decided_by && rec.status !== "pending" ? ` · ${rec.decided_by}` : ""}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="mt-2 shrink-0 border-t border-(--ar-card-border) pt-2 font-mono text-[11px] text-(--ar-muted)">
            J / K move · A approve · R reason
          </div>
        </section>

        {/* Desktop Middle + Right Columns */}
        <div className="hidden min-h-0 lg:flex">
          {selectedRec ? (
            <RecommendationDetailPanel
              rec={selectedRec}
              trail={trail}
              loadingTrail={loadingTrail}
              userRole={userRole}
              reason={reason}
              onReasonChange={setReason}
              reasonRef={desktopReasonRef}
              submitting={submitting}
              actionError={actionError}
              grace={grace}
              onApprove={() => void handleApprove()}
              onReject={() => void handleReject()}
              onUndo={() => void handleUndo()}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center rounded-[12px] border border-(--ar-card-border) bg-(--ar-card-bg) p-6 text-[14px] text-(--ar-muted)">
              {tab === "pending"
                ? "Nothing waiting for a decision"
                : `No ${tab} recommendations`}
            </div>
          )}
        </div>

        {/* Mobile / <1024px overlay sheet */}
        {mobileSheetOpen && selectedRec && (
          <div className="absolute inset-0 z-20 flex flex-col overflow-y-auto bg-console-surface p-4 pb-10 lg:hidden">
            <RecommendationDetailPanel
              rec={selectedRec}
              trail={trail}
              loadingTrail={loadingTrail}
              userRole={userRole}
              reason={reason}
              onReasonChange={setReason}
              reasonRef={mobileReasonRef}
              submitting={submitting}
              actionError={actionError}
              grace={grace}
              onApprove={() => void handleApprove()}
              onReject={() => void handleReject()}
              onUndo={() => void handleUndo()}
              onBack={() => setMobileSheetOpen(false)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
