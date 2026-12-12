"use client";

import { useState, type FormEvent } from "react";
import { useAuth } from "@/lib/auth-context";
import { changePassword } from "@/lib/api";

const STRENGTH = [
  { label: "Too short", color: "#f87171" },
  { label: "Weak", color: "#f87171" },
  { label: "Fair", color: "#facc15" },
  { label: "Good", color: "#a3e635" },
  { label: "Strong", color: "#4ade80" },
];

// 0 = under the 10-character minimum; then one point each for length 14+,
// mixed case, a digit and a symbol (max 4). A hint only; the API decides.
function strengthOf(pw: string): number {
  if (pw.length < 10) return 0;
  let s = 1;
  if (pw.length >= 14) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(4, s);
}

// Shared by Settings and the forced first-login screen. Settings passes
// showStrength for a strength hint under the new password.
export default function ChangePasswordForm({ onDone, showStrength }: { onDone?: () => void; showStrength?: boolean }) {
  const { token, markPasswordChanged } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (next !== confirm) return setError("New passwords do not match.");
    setBusy(true);
    try {
      await changePassword(token, current, next);
      markPasswordChanged();
      setDone(true);
      setCurrent("");
      setNext("");
      setConfirm("");
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change password.");
    } finally {
      setBusy(false);
    }
  }

  const input =
    "w-full rounded-md border border-console-outline-variant/40 bg-console-surface-container/60 px-2.5 py-2 text-sm text-console-on-surface";

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-xs text-console-on-surface-variant">
        Current password
        <input required type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={input} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-console-on-surface-variant">
        New password (10+ characters)
        <input required minLength={10} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={input} />
      </label>
      {showStrength && (
        <div aria-live="polite">
          <div className="flex gap-1" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className="h-1.5 flex-1 rounded-full"
                style={{ background: next && i < Math.max(1, strengthOf(next)) ? STRENGTH[strengthOf(next)].color : "rgba(255,255,255,0.1)" }}
              />
            ))}
          </div>
          <p className="mt-1 text-[11px] text-console-on-surface-variant">
            {next ? STRENGTH[strengthOf(next)].label : "At least 10 characters"}
          </p>
        </div>
      )}
      <label className="flex flex-col gap-1 text-xs text-console-on-surface-variant">
        Confirm new password
        <input required minLength={10} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} />
      </label>
      {error && <p role="alert" className="text-xs text-[var(--sev-critical)]">{error}</p>}
      {done && <p role="status" className="text-xs text-console-primary">Password changed.</p>}
      <button
        type="submit"
        disabled={busy}
        className="cursor-pointer rounded-md border border-console-primary/40 bg-console-primary/10 px-console-md py-console-sm font-console-label-caps text-console-label-caps text-console-primary hover:bg-console-primary/20 disabled:opacity-50"
      >
        {busy ? "Saving…" : "Change password"}
      </button>
    </form>
  );
}
