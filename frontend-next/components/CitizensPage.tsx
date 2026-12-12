"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Bot, Send, Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { fetchCitizenReports, postCitizenChat, reviewCitizenReport } from "@/lib/api";
import { relativeAge } from "@/lib/incident-format";
import type { CitizenReport, ReviewStatus } from "@/lib/types";

// Citizen report review + AG-7 chat, "assistant first" redesign (glass look).
// The AG-7 chat is the main panel on the left, now with a language choice
// (passed to POST /citizen/chat, which already accepts it) and suggested
// questions. The report review moves to a column on the right with the same
// four filters, now with counts. Chat history stays local/ephemeral: there is
// no endpoint for past conversations, and a real citizen has no login.

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const CAPS = "text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6f7ba3]";

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "ta", label: "தமிழ்" },
  { code: "hi", label: "हिन्दी" },
] as const;
type LanguageCode = (typeof LANGUAGES)[number]["code"];

const SUGGESTIONS = [
  "Where is the nearest shelter?",
  "Is drinking water safe?",
  "How do I report a blocked road?",
];

type Filter = "all" | "to-review" | "flagged" | "high-severity" | "low-trust";
const FILTERS: { key: Filter; label: string; test: (r: CitizenReport) => boolean }[] = [
  { key: "all", label: "All", test: () => true },
  { key: "to-review", label: "To review", test: (r) => (r.review_status ?? "pending") === "pending" },
  { key: "flagged", label: "Flagged", test: (r) => r.flagged_for_review },
  { key: "high-severity", label: "High severity", test: (r) => r.claimed_severity >= 0.7 },
  { key: "low-trust", label: "Low trust", test: (r) => r.confidence < 0.5 },
];

interface ChatMessage {
  role: "citizen" | "ag7";
  text: string;
  sources?: string[];
  fallback?: boolean;
  error?: boolean;
}

export default function CitizensPage() {
  const { token, user } = useAuth();
  const canReview = user?.role === "operator" || user?.role === "admin";
  const [reports, setReports] = useState<CitizenReport[]>([]);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [language, setLanguage] = useState<LanguageCode>("en");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchCitizenReports(token).then(setReports).catch(console.error);
  }, [token]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, sending]);

  const counts = useMemo(() => {
    const out = {} as Record<Filter, number>;
    for (const f of FILTERS) out[f.key] = reports.filter(f.test).length;
    return out;
  }, [reports]);

  const filtered = useMemo(() => {
    const test = FILTERS.find((f) => f.key === filter)?.test ?? (() => true);
    return reports
      .filter(test)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [reports, filter]);

  async function review(eventId: string, status: ReviewStatus) {
    setReviewing(eventId);
    setReviewError(null);
    try {
      const out = await reviewCitizenReport(token, eventId, status);
      setReports((prev) => prev.map((r) => (r.event_id === eventId ? { ...r, ...out } : r)));
    } catch {
      setReviewError("Couldn't save that review. Try again.");
    } finally {
      setReviewing(null);
    }
  }

  async function ask(raw: string) {
    const text = raw.trim();
    if (!text || sending) return;
    setMessages((prev) => [...prev, { role: "citizen", text }]);
    setDraft("");
    setSending(true);
    try {
      const reply = await postCitizenChat(text, language);
      setMessages((prev) => [
        ...prev,
        { role: "ag7", text: reply.reply, sources: reply.sources, fallback: reply.language_fallback },
      ]);
    } catch {
      setMessages((prev) => [...prev, { role: "ag7", text: "Sorry, I couldn't reach the assistant.", error: true }]);
    } finally {
      setSending(false);
    }
  }

  function handleSend(e: FormEvent) {
    e.preventDefault();
    ask(draft);
  }

  return (
    <div className="h-full overflow-y-auto bg-[#070c1c] p-5 text-[#eef1ff]">
      <div className="grid min-h-full grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        {/* AG-7 assistant */}
        <section className={`${GLASS} flex min-h-[560px] flex-col overflow-hidden lg:h-[calc(100vh-7rem)]`}>
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#8ea8ff]/15 px-5 py-4">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#8ea8ff]/15 text-[#8ea8ff]">
                <Bot size={20} />
              </span>
              <div>
                <h1 className="text-lg font-semibold">AG-7 Citizen Assistance</h1>
                <p className="text-xs text-[#a9b4d6]">Answers citizens&apos; safety questions from the guidance library.</p>
              </div>
            </div>
            <div className="flex items-center gap-1" role="radiogroup" aria-label="Reply language">
              {LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  role="radio"
                  aria-checked={language === l.code}
                  onClick={() => setLanguage(l.code)}
                  className={`rounded-full px-3 py-1 text-xs transition-colors ${
                    language === l.code
                      ? "bg-[#8ea8ff] font-semibold text-[#0b1640]"
                      : "border border-[#8ea8ff]/25 text-[#a9b4d6] hover:text-[#eef1ff]"
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </header>

          <div className="flex-1 overflow-y-auto px-5 py-4" aria-live="polite">
            {messages.length === 0 && (
              <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
                <Sparkles className="text-[#8ea8ff]" size={28} />
                <p className="max-w-md text-sm text-[#a9b4d6]">
                  Ask AG-7 for guidance — e.g. &quot;What should I do during a flood warning?&quot;
                </p>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`mb-3 flex ${m.role === "citizen" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                    m.role === "citizen"
                      ? "rounded-br-md bg-[#8ea8ff] text-[#0b1640]"
                      : m.error
                        ? "rounded-bl-md border border-[#f87171]/40 bg-[#f87171]/10 text-[#fecaca]"
                        : "rounded-bl-md border border-[#8ea8ff]/15 bg-[#121b38] text-[#eef1ff]"
                  }`}
                >
                  <p className="whitespace-pre-wrap">{m.text}</p>
                  {m.fallback && (
                    <p className="mt-2 text-[11px] text-[#facc15]">
                      This answer isn&apos;t in the language you picked yet.
                    </p>
                  )}
                  {m.sources && m.sources.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {m.sources.map((s) => (
                        <span key={s} className="rounded-full bg-[#8ea8ff]/10 px-2 py-0.5 text-[10px] text-[#a9b4d6]">
                          {s}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {sending && (
              <div className="mb-3 flex justify-start">
                <div className="rounded-2xl rounded-bl-md border border-[#8ea8ff]/15 bg-[#121b38] px-4 py-2.5 text-sm text-[#a9b4d6]">
                  AG-7 is typing…
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          <div className="border-t border-[#8ea8ff]/15 px-5 py-3">
            <div className="mb-3 flex flex-wrap gap-2">
              {SUGGESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={sending}
                  onClick={() => ask(q)}
                  className="rounded-full border border-[#8ea8ff]/25 px-3 py-1 text-xs text-[#a9b4d6] hover:border-[#8ea8ff]/60 hover:text-[#eef1ff] disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
            <form onSubmit={handleSend} className="flex gap-2">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Type a message…"
                disabled={sending}
                aria-label="Message to AG-7"
                className="flex-1 rounded-xl border border-[#8ea8ff]/25 bg-[#0a1124] px-4 py-2.5 text-sm text-[#eef1ff] placeholder:text-[#6f7ba3] focus:border-[#8ea8ff] focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending}
                className="flex items-center gap-2 rounded-xl bg-[#8ea8ff] px-4 py-2.5 text-sm font-semibold text-[#0b1640] hover:bg-[#a9bcff] disabled:opacity-50"
              >
                {sending ? "…" : (
                  <>
                    <Send size={14} /> Send
                  </>
                )}
              </button>
            </form>
          </div>
        </section>

        {/* Report review */}
        <aside className={`${GLASS} flex min-h-[560px] flex-col overflow-hidden p-4 lg:h-[calc(100vh-7rem)]`}>
          <h2 className="text-base font-semibold">Citizen Reports ({filtered.length})</h2>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                aria-pressed={filter === f.key}
                className={`rounded-full px-3 py-1 text-xs transition-colors ${
                  filter === f.key
                    ? "bg-[#8ea8ff] font-semibold text-[#0b1640]"
                    : "border border-[#8ea8ff]/25 text-[#a9b4d6] hover:text-[#eef1ff]"
                }`}
              >
                {f.label} <span className="opacity-70">{counts[f.key]}</span>
              </button>
            ))}
          </div>
          <div className="mt-3 flex-1 space-y-2 overflow-y-auto pr-1">
            {filtered.map((r) => (
              <article key={r.event_id} className="rounded-xl border border-[#8ea8ff]/15 bg-[#0a1124]/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs text-[#a9b4d6]">
                    {r.reporter_id}
                    {r.timestamp && <span className="text-[#6f7ba3]"> · {relativeAge(Date.parse(r.timestamp) / 1000)}</span>}
                  </span>
                  {r.flagged_for_review && (
                    <span className="shrink-0 rounded-full bg-[#f87171]/15 px-2 py-0.5 text-[10px] font-bold uppercase text-[#f87171]">
                      ⚠ Flagged
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-sm text-[#eef1ff]">{r.message}</p>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <Meter label="Claimed severity" value={r.claimed_severity} tone="#fb923c" />
                  <Meter label="Trust" value={r.confidence} tone="#8ea8ff" />
                </div>
                <p className="sr-only">
                  claimed severity {r.claimed_severity.toFixed(2)} · trust {r.confidence.toFixed(2)}
                </p>
                <ReviewRow
                  report={r}
                  canReview={canReview}
                  busy={reviewing === r.event_id}
                  onReview={(status) => review(r.event_id, status)}
                />
                {r.incident_id && (
                  <Link
                    href={`/incidents/${encodeURIComponent(r.incident_id)}`}
                    className="mt-2 inline-block text-[11px] text-[#8ea8ff] hover:underline"
                  >
                    {r.incident_id}
                  </Link>
                )}
              </article>
            ))}
            {filtered.length === 0 && <p className="text-sm text-[#a9b4d6]">No reports match this filter.</p>}
          </div>
          {reviewError && (
            <p role="alert" className="mt-2 text-xs text-[#f87171]">
              {reviewError}
            </p>
          )}
          <p className={`${CAPS} mt-3`}>Trust below 0.50 counts as low trust</p>
        </aside>
      </div>
    </div>
  );
}

function Meter({ label, value, tone }: { label: string; value: number; tone: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div aria-hidden>
      <div className="flex justify-between text-[10px] text-[#6f7ba3]">
        <span>{label}</span>
        <span className="text-[#a9b4d6]">{value.toFixed(2)}</span>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-[#8ea8ff]/10">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: tone }} />
      </div>
    </div>
  );
}

const REVIEW_TONE: Record<ReviewStatus, string> = {
  pending: "text-[#a9b4d6]",
  verified: "text-[#4ade80]",
  dismissed: "text-[#f87171]",
};

// Verify or dismiss a report. Reviewing records a human judgement next to
// the trust score; it never changes the incident by itself.
function ReviewRow({
  report,
  canReview,
  busy,
  onReview,
}: {
  report: CitizenReport;
  canReview: boolean;
  busy: boolean;
  onReview: (status: ReviewStatus) => void;
}) {
  const status = report.review_status ?? "pending";
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
      <span className={REVIEW_TONE[status]}>
        {status === "pending" ? "Not reviewed" : `${status[0].toUpperCase()}${status.slice(1)}`}
        {report.reviewed_by && status !== "pending" && <span className="text-[#6f7ba3]"> by {report.reviewed_by}</span>}
      </span>
      {canReview && (
        <span className="flex gap-1.5">
          {status !== "verified" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onReview("verified")}
              className="rounded-full border border-[#4ade80]/40 px-2.5 py-0.5 text-[#4ade80] hover:bg-[#4ade80]/10 disabled:opacity-50"
            >
              Verify
            </button>
          )}
          {status !== "dismissed" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onReview("dismissed")}
              className="rounded-full border border-[#f87171]/40 px-2.5 py-0.5 text-[#f87171] hover:bg-[#f87171]/10 disabled:opacity-50"
            >
              Dismiss
            </button>
          )}
          {status !== "pending" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onReview("pending")}
              className="rounded-full border border-[#8ea8ff]/25 px-2.5 py-0.5 text-[#a9b4d6] hover:text-[#eef1ff] disabled:opacity-50"
            >
              Undo
            </button>
          )}
        </span>
      )}
    </div>
  );
}
