"use client";

import { useState, type FormEvent } from "react";
import { useAuth } from "@/lib/auth-context";
import { changePassword } from "@/lib/api";
import { evaluatePassword } from "@/lib/auth-ui";

interface ChangePasswordFormProps {
  onDone?: () => void;
  onSuccess?: (newAccessToken?: string) => void;
  initialCurrentPassword?: string;
  authToken?: string | null;
  variant?: "console" | "radar";
  submitLabel?: string;
  showStrength?: boolean;
}

const STRENGTH_BAR_COLORS = ["#2a2e38", "#ff6b5e", "#f2c744", "#4ad18a", "#4ad18a"] as const;

// Shared by Settings, forced first-login screen, and Radar login state 6.
export default function ChangePasswordForm({
  onDone,
  onSuccess,
  initialCurrentPassword,
  authToken,
  variant = "console",
  submitLabel,
  showStrength,
}: ChangePasswordFormProps) {
  const { token: contextToken, markPasswordChanged } = useAuth();
  const [current, setCurrent] = useState(initialCurrentPassword ?? "");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showNext, setShowNext] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const effectiveCurrent = initialCurrentPassword ?? current;
  const effectiveToken = authToken ?? contextToken;
  const rules = evaluatePassword(next, confirm, effectiveCurrent);
  const canSubmit = !busy && (initialCurrentPassword !== undefined || effectiveCurrent.length > 0) && rules.allPassed;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!rules.allPassed) {
      return setError("Please satisfy all password requirements before continuing.");
    }
    setBusy(true);
    try {
      const result = await changePassword(effectiveToken, effectiveCurrent, next);
      if (onSuccess) {
        onSuccess(result.accessToken);
      } else {
        markPasswordChanged(result.accessToken);
      }
      setDone(true);
      if (initialCurrentPassword === undefined) setCurrent("");
      setNext("");
      setConfirm("");
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change password.");
    } finally {
      setBusy(false);
    }
  }

  const segmentColor = STRENGTH_BAR_COLORS[rules.strengthSegments];

  if (variant === "radar") {
    return (
      <form onSubmit={submit} className="flex flex-col" noValidate>
        {initialCurrentPassword === undefined && (
          <>
            <label htmlFor="radar-current-password" className="radar-k">
              TEMPORARY PASSWORD
            </label>
            <div className="radar-fld mt-1 mb-4">
              <input
                id="radar-current-password"
                required
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                className="radar-input"
              />
            </div>
          </>
        )}

        <label htmlFor="radar-new-password" className="radar-k">
          NEW PASSWORD
        </label>
        <div className="radar-fld mt-1 mb-2">
          <input
            id="radar-new-password"
            required
            minLength={10}
            type={showNext ? "text" : "password"}
            autoComplete="new-password"
            autoFocus
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className="radar-input"
          />
          <button
            type="button"
            onClick={() => setShowNext((v) => !v)}
            aria-label={showNext ? "Hide new password" : "Show new password"}
            aria-pressed={showNext}
            className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ color: "var(--acc)" }}
          >
            {showNext ? "HIDE" : "SHOW"}
          </button>
        </div>

        {/* 4-segment strength bar */}
        <div className="mb-2 flex gap-1" aria-hidden="true">
          {[1, 2, 3, 4].map((idx) => (
            <span
              key={idx}
              className="h-1 flex-1 transition-colors"
              style={{
                background: idx <= rules.strengthSegments ? segmentColor : "#2a2e38",
              }}
            />
          ))}
        </div>

        {/* Password rules checklist */}
        <div className="mb-3">
          <div className={`radar-req ${rules.minLength ? "ok" : ""}`}>
            <span aria-hidden="true">{rules.minLength ? "✓" : "○"}</span>
            <span>At least 10 characters</span>
          </div>
          <div className={`radar-req ${rules.differsFromCurrent ? "ok" : ""}`}>
            <span aria-hidden="true">{rules.differsFromCurrent ? "✓" : "○"}</span>
            <span>Not your temporary password</span>
          </div>
          <div className={`radar-req ${rules.matchesConfirm ? "ok" : ""}`}>
            <span aria-hidden="true">{rules.matchesConfirm ? "✓" : "○"}</span>
            <span>Both passwords match</span>
          </div>
        </div>

        <label htmlFor="radar-confirm-password" className="radar-k mt-1">
          CONFIRM PASSWORD
        </label>
        <div className="radar-fld mt-1 mb-5">
          <input
            id="radar-confirm-password"
            required
            minLength={10}
            type={showConfirm ? "text" : "password"}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="radar-input"
          />
          <button
            type="button"
            onClick={() => setShowConfirm((v) => !v)}
            aria-label={showConfirm ? "Hide confirmation password" : "Show confirmation password"}
            aria-pressed={showConfirm}
            className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ color: "var(--acc)" }}
          >
            {showConfirm ? "HIDE" : "SHOW"}
          </button>
        </div>

        {error && (
          <div className="radar-ban e mt-0 mb-4" role="alert">
            <span aria-hidden="true">⚠</span>
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className={`radar-go ${!canSubmit ? "off" : ""}`}
        >
          <span>{busy ? "Saving…" : (submitLabel ?? "Save and continue")}</span>
          <span className="text-[22px]" aria-hidden="true">
            →
          </span>
        </button>
      </form>
    );
  }

  const input =
    "w-full rounded-md border border-console-outline-variant/40 bg-console-surface-container/60 px-2.5 py-2 text-sm text-console-on-surface";

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {initialCurrentPassword === undefined && (
        <label className="flex flex-col gap-1 text-xs text-console-on-surface-variant">
          Current password
          <input
            required
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            className={input}
          />
        </label>
      )}
      <label className="flex flex-col gap-1 text-xs text-console-on-surface-variant">
        New password (10+ characters)
        <input
          required
          minLength={10}
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className={input}
        />
      </label>
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((idx) => (
          <span
            key={idx}
            className="h-1 flex-1 rounded-xs transition-colors"
            style={{
              background: idx <= rules.strengthSegments ? segmentColor : "#2a2e38",
            }}
          />
        ))}
      </div>
      {showStrength && (
        <p aria-live="polite" className="text-[11px] text-console-on-surface-variant">
          {next.length < 10
            ? "Too short"
            : ["Too short", "Weak", "Fair", "Good", "Strong"][rules.strengthSegments]}
        </p>
      )}
      <div className="flex flex-col gap-0.5 text-xs">
        <span className={rules.minLength ? "text-[#7fe3a6]" : "text-console-on-surface-variant"}>
          {rules.minLength ? "✓" : "○"} At least 10 characters
        </span>
        <span className={rules.differsFromCurrent ? "text-[#7fe3a6]" : "text-console-on-surface-variant"}>
          {rules.differsFromCurrent ? "✓" : "○"}{" "}
          {initialCurrentPassword !== undefined
            ? "Not your temporary password"
            : "Different from current password"}
        </span>
        <span className={rules.matchesConfirm ? "text-[#7fe3a6]" : "text-console-on-surface-variant"}>
          {rules.matchesConfirm ? "✓" : "○"} Both passwords match
        </span>
      </div>
      <label className="flex flex-col gap-1 text-xs text-console-on-surface-variant">
        Confirm new password
        <input
          required
          minLength={10}
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className={input}
        />
      </label>
      {error && (
        <p role="alert" className="text-xs text-[var(--sev-critical)]">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="text-xs text-console-primary">
          Password changed.
        </p>
      )}
      <button
        type="submit"
        disabled={!canSubmit}
        className="cursor-pointer rounded-md border border-console-primary/40 bg-console-primary/10 px-console-md py-console-sm font-console-label-caps text-console-label-caps text-console-primary hover:bg-console-primary/20 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? "Saving…" : (submitLabel ?? "Change password")}
      </button>
    </form>
  );
}
