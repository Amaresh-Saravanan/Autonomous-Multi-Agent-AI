"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, MapPin, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useOperationsData } from "@/lib/operations-context";
import { decideRecommendation } from "@/lib/api";
import { relativeAge } from "@/lib/incident-format";
import type { Recommendation, ResourceItem } from "@/lib/types";

// Medical dispatcher workspace, "dispatch board" redesign (glass look).
// Left: AG-4's dispatch advice for the live incident (now with Approve and
// Reject), a feed of AG-4 advice across incidents and the hospital capacity
// table. Right: the ambulance fleet as a board split by status, and the
// emergency supplies. Everything the previous page had stays: AG-4 dispatch
// card, hospital capacity with the under-20%-free warning, the fleet and
// supplies. AG-4's live card still reads operations-context's incidentState
// (the same WS-driven state /command shows).

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const CAPS = "text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6f7ba3]";
const COLUMNS: { status: string; label: string; dot: string }[] = [
  { status: "available", label: "Available", dot: "#4ade80" },
  { status: "dispatched", label: "Dispatched", dot: "#fb923c" },
  { status: "offline", label: "Offline", dot: "#8c909f" },
];
const DECISION_TONE: Record<string, string> = {
  pending: "#facc15",
  approved: "#4ade80",
  rejected: "#f87171",
  overridden: "#a9b4d6",
  expired: "#6f7ba3",
};

export default function MedicalPage() {
  const { token, user } = useAuth();
  const { resources, incidentState, recommendations, ingestRecommendations } = useOperationsData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canDecide = user?.role === "operator" || user?.role === "admin";

  const ag4 = incidentState?.["AG-4"];
  const blackboardRec = ag4 && "action" in ag4 ? ag4 : null;
  // The blackboard keeps the output as posted; the decision lives in the
  // shared recommendations list.
  const casualtyRec: Recommendation | null = blackboardRec
    ? { ...blackboardRec, status: recommendations.find((r) => r.rec_id === blackboardRec.rec_id)?.status ?? blackboardRec.status }
    : null;
  const feed = recommendations
    .filter((r) => r.agent_id === "AG-4")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 8);

  const decide = async (rec: Recommendation, action: "approve" | "reject") => {
    setBusy(true);
    setError(null);
    try {
      ingestRecommendations([await decideRecommendation(token, rec.rec_id, action)]);
    } catch (e) {
      setError(`Couldn't ${action} the dispatch advice (${(e as Error).message}).`);
    } finally {
      setBusy(false);
    }
  };

  if (!resources) {
    return (
      <div className="flex h-full items-center justify-center bg-[#070c1c]">
        <p className="text-[13px] text-[#a9b4d6]">Loading…</p>
      </div>
    );
  }

  const hospitalName = new Map(resources.hospitals.map((h) => [h.id, String(h.name ?? h.id)]));
  const fleet = (status: string) => resources.ambulances.filter((a) => String(a.status ?? "unknown") === status);
  const others = resources.ambulances.filter((a) => !COLUMNS.some((c) => c.status === String(a.status ?? "")));
  const columns = COLUMNS.filter((c) => c.status !== "offline" || fleet("offline").length > 0);

  return (
    <div className="h-full overflow-y-auto bg-[radial-gradient(ellipse_at_10%_0%,rgba(239,68,68,0.08),transparent_40%),radial-gradient(ellipse_at_90%_10%,rgba(94,234,212,0.08),transparent_50%),#070c1c] p-6 text-[#eef1ff]">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-[24px] font-bold">Medical</h1>
          <p className="text-[12px] text-[#a9b4d6]">Hospital beds, ambulances and the medical agent&apos;s dispatch advice</p>
        </div>
        <Link
          href="/map"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#8ea8ff]/30 bg-white/5 px-3 text-[12px] font-semibold hover:bg-white/10"
        >
          <MapPin size={14} /> View on map
        </Link>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-xl border border-[#ef4444]/50 bg-[#ef4444]/10 px-4 py-2 text-[12px] text-[#fca5a5]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1.2fr_1fr]">
        {/* Left column */}
        <div className="flex flex-col gap-4">
          {casualtyRec && (
            <section className={`${GLASS} border-t-[3px] border-t-[#5eead4] p-5`}>
              <div className="mb-1.5 flex items-center gap-2">
                <span className={`${CAPS} flex-1`}>AG-4 dispatch · {casualtyRec.incident_id}</span>
                <span className="text-[11px] font-semibold capitalize" style={{ color: DECISION_TONE[casualtyRec.status] }}>
                  {casualtyRec.status}
                </span>
              </div>
              <div className="font-mono text-[15px] font-semibold">{casualtyRec.action}</div>
              <p className="mt-1.5 text-[13px] leading-5 text-[#d6dcf5]">{casualtyRec.rationale}</p>
              <div className="mt-1 font-mono text-[10px] text-[#6f7ba3]">confidence {casualtyRec.confidence.toFixed(2)}</div>
              {/* NEW: decide on the advice here */}
              {casualtyRec.status === "pending" && canDecide && casualtyRec.rec_id && (
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => decide(casualtyRec, "approve")}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#8ea8ff] py-2 text-[12px] font-semibold text-[#0b1640] disabled:opacity-50"
                  >
                    <Check size={13} /> Approve
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => decide(casualtyRec, "reject")}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[#8ea8ff]/30 bg-white/5 py-2 text-[12px] font-semibold disabled:opacity-50"
                  >
                    <X size={13} /> Reject
                  </button>
                </div>
              )}
            </section>
          )}

          {/* NEW: AG-4 advice across every incident */}
          <section className={`${GLASS} p-4`}>
            <h2 className={`${CAPS} mb-2`}>Medical advice across incidents</h2>
            {feed.map((r) => (
              <Link
                key={r.rec_id}
                href={`/incidents/${r.incident_id}`}
                className="flex items-start gap-3 border-b border-[#8ea8ff]/[0.07] py-2 text-[12px] last:border-0 hover:bg-white/[0.03]"
              >
                <span className="w-14 flex-none font-mono text-[10px] text-[#6f7ba3]">
                  {relativeAge(Date.parse(r.created_at) / 1000)}
                </span>
                <span className="w-36 flex-none truncate font-mono text-[#8ea8ff]">{r.action}</span>
                <span className="flex-1 text-[#d6dcf5]">{r.rationale}</span>
                <span className="flex-none text-[10px] capitalize" style={{ color: DECISION_TONE[r.status] }}>
                  {r.status}
                </span>
              </Link>
            ))}
            {feed.length === 0 && <p className="text-[12px] text-[#a9b4d6]">No medical advice yet.</p>}
          </section>

          <section className={`${GLASS} overflow-hidden`}>
            <h2 className="border-b border-[#8ea8ff]/10 px-4 py-3 text-[13px] font-semibold">Hospital capacity</h2>
            {resources.hospitals.map((h) => {
              const cap = Number(h.capacity ?? 0);
              const free = Number(h.free_beds ?? 0);
              const frac = cap > 0 ? free / cap : 0;
              const low = cap > 0 && frac < 0.2;
              return (
                <div
                  key={h.id}
                  className={`flex items-center gap-3 border-b border-[#8ea8ff]/[0.07] px-4 py-3 last:border-0 ${low ? "bg-[#ef4444]/[0.08]" : ""}`}
                >
                  <span className="flex-1 text-[13px] font-semibold">{String(h.name ?? h.id)}</span>
                  <span className="h-1.5 w-32 overflow-hidden rounded bg-white/10">
                    <i className="block h-full" style={{ width: `${Math.round(frac * 100)}%`, background: low ? "#ef4444" : "#8ea8ff" }} />
                  </span>
                  <span className={`w-28 text-right font-mono text-[12px] ${low ? "font-bold text-[#ef4444]" : "text-[#a9b4d6]"}`}>
                    {low && "⚠ "}
                    {free}/{cap} free
                  </span>
                </div>
              );
            })}
          </section>
        </div>

        {/* Right column */}
        <div className="flex flex-col gap-4">
          {/* NEW: fleet as a board by status */}
          <section>
            <h2 className={`${CAPS} mb-2`}>Ambulance fleet</h2>
            <div className={`grid gap-3 ${columns.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
              {columns.map((c) => (
                <div key={c.status} className={`${GLASS} p-3`}>
                  <div className="mb-2 flex items-center gap-2">
                    <i className="h-2 w-2 rounded-full" style={{ background: c.dot }} />
                    <span className="flex-1 text-[13px] font-semibold">{c.label}</span>
                    <span className="font-mono text-[12px] text-[#a9b4d6]">{fleet(c.status).length}</span>
                  </div>
                  {fleet(c.status).map((a) => (
                    <AmbulanceCard key={a.id} a={a} base={hospitalName.get(String(a.hospital_id ?? ""))} />
                  ))}
                  {fleet(c.status).length === 0 && <p className="text-[11px] text-[#6f7ba3]">None</p>}
                </div>
              ))}
            </div>
            {others.length > 0 && (
              <div className={`${GLASS} mt-3 p-3`}>
                <div className="mb-2 text-[13px] font-semibold">Other status</div>
                {others.map((a) => (
                  <AmbulanceCard key={a.id} a={a} base={hospitalName.get(String(a.hospital_id ?? ""))} showStatus />
                ))}
              </div>
            )}
          </section>

          {resources.supplies && (
            <section className={`${GLASS} p-4`}>
              <h2 className="mb-3 text-[13px] font-semibold">Emergency supplies</h2>
              <div className="grid grid-cols-2 gap-2.5">
                {Object.entries(resources.supplies).map(([key, value]) => (
                  <div key={key} className="rounded-xl bg-white/5 px-3 py-2.5">
                    <div className={`${CAPS} capitalize`}>{key.replace(/_/g, " ")}</div>
                    <div className="font-mono text-[16px] font-bold">{value.toLocaleString()}</div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function AmbulanceCard({ a, base, showStatus }: { a: ResourceItem; base?: string; showStatus?: boolean }) {
  return (
    <div className="mb-2 rounded-xl border border-[#8ea8ff]/12 bg-white/[0.04] px-3 py-2 last:mb-0">
      <div className="text-[13px] font-semibold">{String(a.name ?? a.id)}</div>
      {base && <div className="text-[11px] text-[#a9b4d6]">Based at {base}</div>}
      {showStatus && <div className="text-[11px] text-[#a9b4d6]">{String(a.status ?? "unknown")}</div>}
    </div>
  );
}
