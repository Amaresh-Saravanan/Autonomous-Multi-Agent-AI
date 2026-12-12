"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { BookOpen, Cross, House, Phone, Waves, Wind } from "lucide-react";
import { postCitizenChat, postCitizenReport } from "@/lib/api";
import ThemeToggle from "@/components/ThemeToggle";

// Public citizen help (PRD UI-6), "help hub" redesign (glass look):
// multilingual assistant + incident report. No login — citizens aren't
// platform users. Both calls go through same-origin server routes that hold
// the device credential; reports are trust-scored by the backend and reviewed
// by operators, never acted on automatically. New: a Call 112 button (India's
// single emergency number), quick topics that ask the assistant in one tap,
// language chips, and severity in plain words.
const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी" },
  { code: "ta", label: "தமிழ்" },
  { code: "te", label: "తెలుగు" },
  { code: "bn", label: "বাংলা" },
  { code: "mr", label: "मराठी" },
];

const TOPICS = [
  { title: "Evacuation", hint: "When and how to leave", icon: BookOpen, question: "When should I evacuate and how do I do it safely?" },
  { title: "Shelters", hint: "Where to go", icon: House, question: "How do I find the nearest relief shelter?" },
  { title: "First aid", hint: "Cuts, burns, drowning", icon: Cross, question: "What first aid can I give until help arrives?" },
  { title: "Floods", hint: "Before, during, after", icon: Waves, question: "What should I do before, during and after a flood?" },
  { title: "Cyclones", hint: "Warnings and safety", icon: Wind, question: "How do I stay safe during a cyclone warning?" },
];

// Plain-word severity mapped onto the API's 0–1 claimed_severity.
// "Not sure" keeps the old default of 0.5.
const SEVERITY = [
  { label: "Not sure", value: 0.5, color: "#8ea8ff" },
  { label: "Minor", value: 0.2, color: "#4ade80" },
  { label: "Moderate", value: 0.4, color: "#a3e635" },
  { label: "Serious", value: 0.6, color: "#facc15" },
  { label: "Severe", value: 0.8, color: "#f97316" },
  { label: "Life-threatening", value: 1, color: "#ef4444" },
];

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const FIELD =
  "w-full rounded-xl border border-[#8ea8ff]/20 bg-white/5 px-3 py-2.5 text-sm text-[#eef1ff] outline-none placeholder:text-[#7f8bb5] focus:border-[#8ea8ff]/50";
const PRIMARY =
  "inline-flex min-h-10 items-center justify-center rounded-xl bg-[linear-gradient(135deg,#8ea8ff,#5eead4)] px-5 text-sm font-semibold text-[#0b1640] disabled:opacity-50";

interface Msg {
  role: "you" | "assistant";
  text: string;
  note?: string;
  sources?: string[];
}

export default function CitizenPage() {
  const [language, setLanguage] = useState("en");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [reportText, setReportText] = useState("");
  const [severity, setSeverity] = useState(0.5);
  const [contact, setContact] = useState("");
  const [reportState, setReportState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [limited, setLimited] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  async function ask(text: string) {
    if (!text || sending) return;
    setMessages((m) => [...m, { role: "you", text }]);
    setSending(true);
    try {
      const reply = await postCitizenChat(text, language);
      setMessages((m) => [...m, {
        role: "assistant",
        text: reply.reply,
        sources: reply.sources,
        note: reply.language_fallback ? "This answer is not available in your selected language yet." : undefined,
      }]);
    } catch {
      setMessages((m) => [
        ...m,
        { role: "assistant", text: "The assistant is unavailable right now. If you are in danger, call your local emergency number." },
      ]);
    } finally {
      setSending(false);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50);
    }
  }

  function send(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setDraft("");
    void ask(text);
  }

  async function report(e: FormEvent) {
    e.preventDefault();
    if (!reportText.trim() || reportState === "sending") return;
    setReportState("sending");
    setLimited(false);
    try {
      let coords: { lat?: number; lon?: number } = {};
      if ("geolocation" in navigator) {
        coords = await new Promise((resolve) =>
          navigator.geolocation.getCurrentPosition(
            (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
            () => resolve({}),
            { timeout: 4000 }
          )
        );
      }
      await postCitizenReport({
        message: reportText.trim(),
        claimed_severity: severity,
        reporter_contact: contact.trim() || undefined,
        ...coords,
      });
      setReportState("sent");
      setReportText("");
    } catch (err) {
      setLimited(String(err).includes("429"));
      setReportState("error");
    }
  }

  return (
    <div className="min-h-screen bg-[#070c1c] bg-[radial-gradient(ellipse_at_15%_0%,rgba(94,234,212,0.08),transparent_40%),radial-gradient(ellipse_at_85%_10%,rgba(142,168,255,0.14),transparent_50%)] px-4 py-6 text-[#eef1ff] sm:px-8">
      <div className="mx-auto flex max-w-6xl flex-col gap-5">
        <div className="flex items-center">
          <Link href="/" className="flex-1 text-xs text-[#7f8bb5] hover:text-[#eef1ff]">← Home</Link>
          <ThemeToggle />
        </div>

        <div>
          <h1 className="text-3xl font-bold">Citizen help</h1>
          <p className="mt-1 text-sm text-[#a9b4d6]">Safety guidance and incident reporting.</p>
        </div>

        <section
          className={`${GLASS} flex flex-wrap items-center gap-4 border-[#ef4444]/45 bg-[linear-gradient(135deg,rgba(239,68,68,0.16),rgba(12,18,40,0.85))] px-5 py-4`}
        >
          <div className="min-w-60 flex-1">
            <p className="text-sm font-bold">
              If you or someone else is in immediate danger, call your local emergency number first.
            </p>
            <p className="mt-0.5 text-xs text-[#fca5a5]">In India, 112 reaches police, fire and ambulance.</p>
          </div>
          <a
            href="tel:112"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[linear-gradient(135deg,#ef4444,#f97316)] px-5 text-sm font-bold text-white"
          >
            <Phone size={16} /> Call 112
          </a>
        </section>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {TOPICS.map(({ title, hint, icon: Icon, question }) => (
            <button
              key={title}
              type="button"
              disabled={sending}
              onClick={() => void ask(question)}
              className={`${GLASS} flex flex-col items-start gap-1 p-3.5 text-left hover:border-[#8ea8ff]/50 disabled:opacity-60`}
            >
              <Icon size={18} className="text-[#5eead4]" aria-hidden />
              <span className="text-sm font-semibold">{title}</span>
              <span className="text-[11px] text-[#7f8bb5]">{hint}</span>
            </button>
          ))}
        </div>

        <div className="grid items-start gap-5 lg:grid-cols-[1.2fr_1fr]">
          <section className={`${GLASS} flex h-[30rem] flex-col gap-3 p-5`} aria-label="Safety assistant">
            <h2 className="text-[15px] font-semibold">Safety assistant</h2>
            <div role="radiogroup" aria-label="Language" className="flex flex-wrap gap-1.5">
              {LANGUAGES.map((l) => {
                const on = language === l.code;
                return (
                  <button
                    key={l.code}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setLanguage(l.code)}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold ${on ? "bg-[#8ea8ff] text-[#0b1640]" : "bg-white/5 text-[#cfd6f3] hover:bg-white/10"}`}
                  >
                    {l.label}
                  </button>
                );
              })}
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto pr-1" aria-live="polite">
              {messages.length === 0 && (
                <p className="text-xs text-[#7f8bb5]">Ask about evacuation, shelters, first aid or what to do during a flood or cyclone. Answers come from official guidance; if none applies, the assistant says so.</p>
              )}
              {messages.map((m, i) => (
                <div
                  key={i}
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${m.role === "you" ? "ml-auto bg-[#8ea8ff]/22" : "bg-white/5"}`}
                >
                  {m.text}
                  {m.sources && m.sources.length > 0 && (
                    <p className="mt-1.5 text-[11px] text-[#7f8bb5]">Source: {m.sources.join(", ")}</p>
                  )}
                  {m.note && <p className="mt-1 text-[11px] text-[#7f8bb5]">{m.note}</p>}
                </div>
              ))}
              {sending && <p className="text-xs text-[#7f8bb5]">The assistant is typing…</p>}
              <div ref={bottomRef} />
            </div>
            <form onSubmit={send} className="flex gap-2">
              <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} placeholder="Type your question" className={FIELD} aria-label="Your question" />
              <button disabled={sending} className={PRIMARY}>
                {sending ? "…" : "Send"}
              </button>
            </form>
          </section>

          <section className={`${GLASS} flex flex-col gap-3 p-5`} aria-label="Report an incident">
            <h2 className="text-[15px] font-semibold">Report an incident</h2>
            <p className="text-xs text-[#7f8bb5]">Reports are checked against sensor data before anyone acts on them. Your device location is attached only if you allow it.</p>
            {reportState === "sent" ? (
              <div className="flex flex-col gap-3">
                <p className="rounded-xl border border-[#4ade80]/30 bg-[#4ade80]/10 p-3 text-sm">Thank you — your report was received and will be reviewed by the response team.</p>
                <button type="button" onClick={() => setReportState("idle")} className="self-start text-xs text-[#8ea8ff] underline">
                  Report something else
                </button>
              </div>
            ) : (
              <form onSubmit={report} className="flex flex-col gap-3">
                <label className="flex flex-col gap-1 text-xs text-[#a9b4d6]">
                  What is happening?
                  <textarea required value={reportText} onChange={(e) => setReportText(e.target.value)} maxLength={2000} rows={4} className={FIELD} />
                </label>
                <div>
                  <div id="severity-label" className="mb-1.5 text-xs text-[#a9b4d6]">How severe is it?</div>
                  <div role="radiogroup" aria-labelledby="severity-label" className="flex flex-wrap gap-1.5">
                    {SEVERITY.map((s) => {
                      const on = severity === s.value;
                      return (
                        <button
                          key={s.label}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => setSeverity(s.value)}
                          className={`rounded-xl px-2.5 py-1.5 text-xs font-semibold ${on ? "text-[#0b1640]" : "bg-white/5 text-[#cfd6f3] hover:bg-white/10"}`}
                          style={on ? { background: s.color } : undefined}
                        >
                          {s.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <label className="flex flex-col gap-1 text-xs text-[#a9b4d6]">
                  Contact (optional)
                  <input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={200} className={FIELD} autoComplete="tel" />
                </label>
                {reportState === "error" && (
                  <p role="alert" className="text-xs text-[#f87171]">
                    {limited ? "Too many reports from this connection — please wait a minute." : "Couldn't send the report. Please try again, or call local emergency services."}
                  </p>
                )}
                <button disabled={reportState === "sending"} className={PRIMARY}>
                  {reportState === "sending" ? "Sending…" : "Send report"}
                </button>
              </form>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
