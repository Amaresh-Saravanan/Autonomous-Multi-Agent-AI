"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, Search } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { approveAccessRequest, fetchAccessRequests, fetchAgencies, rejectAccessRequest } from "@/lib/api";
import { relativeAge } from "@/lib/incident-format";
import type { AccessRequest, AgencyOption } from "@/lib/types";
import TeamPanel from "./TeamPanel";

// Admin queue for signup and password-reset requests (SEC-1), "review inbox"
// redesign (glass look). Left: pending requests with search, a kind filter
// and how long each has waited. Right: the selected request in full with
// agency/role pickers and Approve/Reject, then the history. Approving shows
// the one-time temporary password HERE ONLY — the admin passes it to the user
// through a trusted channel; the API never stores or re-shows it. Below the
// queue, the team list (TeamPanel) manages existing accounts.

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const CAPS = "text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6f7ba3]";
const SELECT = "h-9 rounded-xl border border-[#8ea8ff]/25 bg-[#070c1c]/60 px-2 text-xs text-[#eef1ff]";
const LONG_WAIT_S = 4 * 3600;

type KindFilter = "all" | AccessRequest["kind"];
const FILTERS: { id: KindFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "SIGNUP", label: "New accounts" },
  { id: "RESET", label: "Password resets" },
];

function kindLabel(r: AccessRequest): string {
  return r.kind === "SIGNUP" ? "New account" : "Password reset";
}

function waitOf(r: AccessRequest, nowS: number): { age: string; long: boolean } {
  const t = r.created_at ? Date.parse(r.created_at) : NaN;
  if (Number.isNaN(t)) return { age: "", long: false };
  return { age: relativeAge(t / 1000), long: nowS - t / 1000 >= LONG_WAIT_S };
}

export default function AccessPage() {
  const { token, user } = useAuth();
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);
  const [agencyFor, setAgencyFor] = useState<Record<string, string>>({});
  const [roleFor, setRoleFor] = useState<Record<string, string>>({});
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowS, setNowS] = useState(() => Date.now() / 1000);

  const load = useCallback(() => {
    fetchAccessRequests(token).then(setRequests).catch(() => setError("Could not load requests."));
    fetchAgencies(token).then(setAgencies).catch(() => undefined);
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const id = window.setInterval(() => setNowS(Date.now() / 1000), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const pending = useMemo(
    () =>
      requests
        .filter((r) => r.status === "PENDING")
        .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "")),
    [requests],
  );
  const decided = useMemo(
    () =>
      requests
        .filter((r) => r.status !== "PENDING")
        .sort((a, b) => (b.decided_at ?? "").localeCompare(a.decided_at ?? "")),
    [requests],
  );
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pending.filter(
      (r) =>
        (kind === "all" || r.kind === kind) &&
        (!q || `${r.email} ${r.full_name ?? ""}`.toLowerCase().includes(q)),
    );
  }, [pending, query, kind]);

  if (user?.role !== "admin") return null;

  const sel = shown.find((r) => r.id === selectedId) ?? shown[0] ?? null;

  async function approve(r: AccessRequest) {
    setError(null);
    setBusy(true);
    try {
      const out = await approveAccessRequest(token, r.id, {
        agency_id: agencyFor[r.id] || agencies[0]?.id,
        role: roleFor[r.id] || undefined,
      });
      setIssued({ email: out.email, password: out.temporary_password });
      setCopied(false);
      setSelectedId(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approve failed.");
    } finally {
      setBusy(false);
    }
  }

  async function reject(r: AccessRequest) {
    setError(null);
    setBusy(true);
    try {
      await rejectAccessRequest(token, r.id);
      setSelectedId(null);
      load();
    } catch {
      setError("Reject failed.");
    } finally {
      setBusy(false);
    }
  }

  async function copyPassword() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.password);
      setCopied(true);
    } catch {
      /* clipboard unavailable: the password stays selectable */
    }
  }

  const counts: Record<KindFilter, number> = {
    all: pending.length,
    SIGNUP: pending.filter((r) => r.kind === "SIGNUP").length,
    RESET: pending.filter((r) => r.kind === "RESET").length,
  };
  const selWait = sel ? waitOf(sel, nowS) : null;

  return (
    <div className="h-full overflow-y-auto bg-[#070c1c] bg-[radial-gradient(ellipse_at_10%_0%,rgba(168,85,247,0.07),transparent_40%),radial-gradient(ellipse_at_90%_10%,rgba(142,168,255,0.12),transparent_50%)] px-6 py-5 text-[#eef1ff]">
      <h1 className="text-2xl font-bold">Access requests</h1>
      <p className="mb-4 text-xs text-[#a9b4d6]">
        New accounts and password resets waiting for an admin. A temporary password is shown here once, on approval.
      </p>

      {issued && (
        <div
          role="status"
          className={`${GLASS} mb-4 border-[#8ea8ff]/50 bg-[linear-gradient(160deg,rgba(142,168,255,0.16),rgba(12,18,40,0.8))] px-4 py-3.5`}
        >
          <p className={`${CAPS} text-[#8ea8ff]`}>Temporary password — shown once</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-sm">
            <span>{issued.email}:</span>
            <code className="select-all rounded-lg bg-black/35 px-2 py-1 font-mono">{issued.password}</code>
            <button
              type="button"
              onClick={copyPassword}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-xl border border-[#8ea8ff]/25 bg-[#8ea8ff]/10 px-3 text-xs hover:bg-[#8ea8ff]/20"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-[#a9b4d6]">
            Share it through a trusted channel. The user must set their own password at first sign-in.
          </p>
          <button onClick={() => setIssued(null)} className="mt-1.5 cursor-pointer text-[11px] text-[#8ea8ff] underline">
            I have noted it — dismiss
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mb-3 text-sm text-[#f87171]">
          {error}
        </p>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <label className="relative">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#7f8bb5]" />
          <span className="sr-only">Search requests</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or email"
            className="h-9 w-64 rounded-xl border border-[#8ea8ff]/20 bg-white/5 pl-8 pr-3 text-[13px] text-[#eef1ff] outline-none placeholder:text-[#7f8bb5] focus:border-[#8ea8ff]/50"
          />
        </label>
        <div role="radiogroup" aria-label="Filter by request type" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => {
            const on = kind === f.id;
            return (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setKind(f.id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${on ? "bg-[#8ea8ff] text-[#0b1640]" : "bg-white/5 text-[#a9b4d6] hover:bg-white/10"}`}
              >
                {f.label} <span className="font-mono">{counts[f.id]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[340px_1fr]">
        <section className={`${GLASS} overflow-hidden`}>
          <h2 className={`${CAPS} border-b border-[#8ea8ff]/12 px-3.5 py-3`}>Pending ({pending.length})</h2>
          {shown.map((r) => {
            const on = r.id === sel?.id;
            const w = waitOf(r, nowS);
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedId(r.id)}
                aria-pressed={on}
                className={`block w-full border-b border-[#8ea8ff]/7 px-3.5 py-3 text-left ${on ? "bg-[#8ea8ff]/12" : "hover:bg-white/5"}`}
              >
                <span className="flex items-center gap-2 text-xs">
                  <span className="flex-1 truncate font-semibold">{r.email}</span>
                  <span className={`font-mono text-[10px] ${w.long ? "text-[#f97316]" : "text-[#7f8bb5]"}`}>{w.age}</span>
                </span>
                <span
                  className={`mt-1.5 inline-flex h-5 items-center rounded-full bg-white/5 px-2 text-[10px] font-semibold ${r.kind === "SIGNUP" ? "text-[#8ea8ff]" : "text-[#facc15]"}`}
                >
                  {kindLabel(r)}
                </span>
              </button>
            );
          })}
          {pending.length === 0 && <p className="px-3.5 py-6 text-sm text-[#a9b4d6]">No pending requests.</p>}
          {pending.length > 0 && shown.length === 0 && (
            <p className="px-3.5 py-6 text-sm text-[#a9b4d6]">No requests match this search or filter.</p>
          )}
        </section>

        <div className="flex flex-col gap-4">
          {sel && (
            <section className={`${GLASS} flex flex-col gap-3.5 p-5`}>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex h-5 items-center rounded-full bg-white/5 px-2.5 text-[10px] font-semibold ${sel.kind === "SIGNUP" ? "text-[#8ea8ff]" : "text-[#facc15]"}`}
                >
                  {kindLabel(sel)}
                </span>
                {selWait?.age && (
                  <span
                    className={`inline-flex h-5 items-center rounded-full px-2.5 text-[10px] font-semibold ${selWait.long ? "bg-[#f97316]/12 text-[#f97316]" : "bg-white/5 text-[#7f8bb5]"}`}
                  >
                    waiting {selWait.age}
                  </span>
                )}
                {sel.created_at && (
                  <span className="ml-auto font-mono text-[10px] text-[#6f7ba3]">{new Date(sel.created_at).toLocaleString()}</span>
                )}
              </div>
              <div>
                <div className="text-lg font-bold">{sel.email}</div>
                {sel.full_name && <div className="text-xs text-[#a9b4d6]">{sel.full_name}</div>}
              </div>
              {sel.kind === "SIGNUP" ? (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl bg-white/5 p-2.5">
                      <div className={CAPS}>Self-described agency</div>
                      <div className="mt-1 text-[13px]">{sel.agency_text || "—"}</div>
                    </div>
                    <div className="rounded-xl bg-white/5 p-2.5">
                      <div className={CAPS}>Asked for</div>
                      <div className="mt-1 text-[13px]">{sel.requested_role ?? "no preference"}</div>
                    </div>
                  </div>
                  <div className={CAPS}>Give access as</div>
                </>
              ) : (
                <p className="text-xs text-[#a9b4d6]">Approving issues a new temporary password for this account.</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {sel.kind === "SIGNUP" && (
                  <>
                    <select
                      aria-label="Agency"
                      className={SELECT}
                      value={agencyFor[sel.id] ?? agencies[0]?.id ?? ""}
                      onChange={(e) => setAgencyFor((m) => ({ ...m, [sel.id]: e.target.value }))}
                    >
                      {agencies.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Role"
                      className={SELECT}
                      value={roleFor[sel.id] ?? sel.requested_role ?? "VIEWER"}
                      onChange={(e) => setRoleFor((m) => ({ ...m, [sel.id]: e.target.value }))}
                    >
                      <option value="VIEWER">Viewer</option>
                      <option value="OPERATOR">Operator</option>
                      <option value="ADMIN">Admin</option>
                    </select>
                  </>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => approve(sel)}
                  className="inline-flex min-h-9 items-center rounded-xl bg-[linear-gradient(135deg,#8ea8ff,#5eead4)] px-4 text-xs font-semibold text-[#0b1640] disabled:opacity-50"
                >
                  Approve
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => reject(sel)}
                  className="inline-flex min-h-9 items-center rounded-xl border border-[#f87171]/40 bg-[#f87171]/10 px-4 text-xs font-medium text-[#fca5a5] hover:bg-[#f87171]/20 disabled:opacity-50"
                >
                  Reject
                </button>
              </div>
            </section>
          )}

          {decided.length > 0 && (
            <section className={`${GLASS} p-4`}>
              <h2 className="mb-2.5 text-[13px] font-semibold">
                History <span className="font-mono text-[#6f7ba3]">{decided.length}</span>
              </h2>
              {decided.map((r) => {
                const ok = r.status === "APPROVED";
                return (
                  <div key={r.id} className="flex items-center gap-2.5 border-b border-[#8ea8ff]/7 py-2 text-xs last:border-0">
                    <span className="flex-1">
                      <b className="font-semibold">{r.email}</b>
                      <span className="block text-[11px] text-[#7f8bb5]">{r.kind === "SIGNUP" ? "new account" : "reset"}</span>
                    </span>
                    {r.decided_at && <span className="text-[11px] text-[#6f7ba3]">{waitOf({ ...r, created_at: r.decided_at }, nowS).age}</span>}
                    <span
                      className={`inline-flex h-5 items-center rounded-full px-2.5 text-[10px] font-semibold ${ok ? "bg-[#4ade80]/12 text-[#4ade80]" : "bg-[#f87171]/12 text-[#f87171]"}`}
                    >
                      {r.status.toLowerCase()}
                    </span>
                  </div>
                );
              })}
            </section>
          )}
        </div>
      </div>
      <TeamPanel agencies={agencies} />
    </div>
  );
}
