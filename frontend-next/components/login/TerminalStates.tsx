"use client";

import { useState, type CSSProperties, type FormEvent } from "react";
import Link from "next/link";
import ChangePasswordForm from "@/components/ChangePasswordForm";
import type { LoginResult } from "@/lib/api";
import {
  ROLES,
  ROLE_BY_ID,
  formatCountdown,
  type RoleId,
} from "@/lib/auth-ui";

export type TerminalPhase =
  | "form"
  | "locked"
  | "signing_in"
  | "mismatch"
  | "first_login";

export interface TerminalErrorState {
  message: string;
  markFieldsInvalid: boolean;
}

interface TerminalStatesProps {
  phase: TerminalPhase;
  selectedRole: RoleId;
  mockMode: boolean;
  email: string;
  password: string;
  remember: boolean;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onRememberChange: (value: boolean) => void;
  onSubmit: (e: FormEvent) => void;
  onDemoSignIn: (role: RoleId) => void;
  errorState: TerminalErrorState | null;
  expiredNextLabel: string | null;
  isExpired: boolean;
  lockRemaining: number;
  lockTotal: number;
  signingStep: number;
  signingTargetLabel: string;
  pendingSession: LoginResult | null;
  tempPassword: string;
  onConfirmMismatch: () => void;
  onChooseDifferentRole: () => void;
  onUseAnotherAccount: () => void;
  onPasswordChanged: (newAccessToken?: string) => void;
}

const SIGNING_STEPS = [
  "Credentials verified",
  "Confirming your role",
  "Loading your agency",
] as const;

const SIGNING_PROGRESS_PCT = [20, 48, 76, 100] as const;

function TerminalFooter() {
  return (
    <p className="mt-auto border-t border-[#232733] pt-4 text-[13px] leading-[19px] text-[#8a90a0]">
      No account?{" "}
      <Link
        href="/signup"
        className="text-[#b6bccb] underline-offset-2 hover:text-white hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]"
      >
        Ask your administrator.
      </Link>{" "}
      Citizens can use the{" "}
      <Link
        href="/citizen"
        className="text-[#b6bccb] underline-offset-2 hover:text-white hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]"
      >
        public help chat
      </Link>{" "}
      without signing in.
    </p>
  );
}

function MockModeView({
  selectedRole,
  onDemoSignIn,
}: {
  selectedRole: RoleId;
  onDemoSignIn: (role: RoleId) => void;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <h2 className="mt-[26px] mb-1 text-[32px] leading-[40px] font-semibold">
        Sign in
      </h2>
      <p className="mb-5 text-[#9aa0b0]">
        Demo mode: pick a role. No account or password needed.
      </p>
      <div className="radar-ban i mt-0 mb-5" role="status">
        <span aria-hidden="true">ⓘ</span>
        <span>
          Running in demo mode with fixture data. No backend connection required.
        </span>
      </div>
      <div className="flex flex-col gap-3">
        {ROLES.map((role) => {
          const isSelected = role.id === selectedRole;
          return (
            <button
              key={role.id}
              type="button"
              onClick={() => onDemoSignIn(role.id)}
              className={isSelected ? "radar-go" : "radar-sec"}
              style={{ "--acc": role.accent } as CSSProperties}
            >
              <span>Continue as demo {role.label}</span>
              {isSelected && (
                <span className="text-[22px]" aria-hidden="true">
                  →
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-6 flex flex-1 flex-col">
        <TerminalFooter />
      </div>
    </div>
  );
}

function LockedView({
  lockRemaining,
  lockTotal,
}: {
  lockRemaining: number;
  lockTotal: number;
}) {
  const pct =
    lockTotal > 0
      ? Math.max(0, Math.min(100, (lockRemaining / lockTotal) * 100))
      : 0;

  return (
    <div className="flex flex-1 flex-col">
      <h2 className="mt-[26px] mb-1 text-[28px] leading-[34px] font-semibold">
        Temporarily locked
      </h2>
      <p className="m-0 text-[14px] text-[#9aa0b0]" role="alert">
        Too many failed attempts. This protects your account.
      </p>

      <div className="my-7 text-center">
        <div
          className="radar-mono text-[54px] leading-[60px] font-semibold text-[#f2c744]"
          style={{ textShadow: "0 0 30px rgba(242, 199, 68, 0.33)" }}
        >
          {formatCountdown(lockRemaining)}
        </div>
        <div className="radar-k mt-1">UNTIL YOU CAN TRY AGAIN</div>
      </div>

      <div className="my-4 h-1 bg-[#232733]" aria-hidden="true">
        <div
          className="h-full bg-[#f2c744] transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>

      <button type="button" disabled className="radar-go off mt-2">
        <span>Sign in</span>
        <span aria-hidden="true">🔒</span>
      </button>

      <p className="mt-4 text-center text-[13px] text-[#8a90a0]">
        In a hurry? Ask another administrator to reset your password.
      </p>
    </div>
  );
}

function SigningInView({
  signingStep,
  signingTargetLabel,
}: {
  signingStep: number;
  signingTargetLabel: string;
}) {
  const steps = [...SIGNING_STEPS, `Opening ${signingTargetLabel}`];
  const progress = SIGNING_PROGRESS_PCT[signingStep] ?? 48;

  return (
    <div className="flex flex-1 flex-col" role="status" aria-live="polite">
      <h2 className="mt-[26px] mb-1 text-[28px] leading-[34px] font-semibold">
        Checking your access
      </h2>
      <p className="mb-6 text-[14px] text-[#9aa0b0]">This takes a few seconds.</p>

      <div className="flex flex-col gap-1">
        {steps.map((label, idx) => {
          const done = idx < signingStep;
          const active = idx === signingStep;
          return (
            <div
              key={label}
              className="radar-step"
              style={{
                color: !done && !active ? "#848b9c" : "#e1e2ec",
              }}
            >
              <span
                aria-hidden="true"
                className={`radar-sd ${done ? "d1" : active ? "d2" : "d3"}`}
              >
                {done ? "✓" : active ? "●" : ""}
              </span>
              {active ? <b>{label}</b> : <span>{label}</span>}
            </div>
          );
        })}
      </div>

      <div className="mt-6 h-1 bg-[#232733]" aria-hidden="true">
        <div
          className="h-full transition-[width] duration-300"
          style={{
            width: `${progress}%`,
            background: "var(--acc)",
            boxShadow: "0 0 12px var(--acc)",
          }}
        />
      </div>
    </div>
  );
}

function MismatchView({
  selectedRole,
  pendingSession,
  onConfirmMismatch,
  onChooseDifferentRole,
  onUseAnotherAccount,
}: {
  selectedRole: RoleId;
  pendingSession: LoginResult;
  onConfirmMismatch: () => void;
  onChooseDifferentRole: () => void;
  onUseAnotherAccount: () => void;
}) {
  const chosenMeta = ROLE_BY_ID[selectedRole];
  const realMeta = ROLE_BY_ID[pendingSession.user.role];

  return (
    <div className="flex flex-1 flex-col">
      <h2 className="mt-[26px] mb-1 text-[24px] leading-[30px] font-semibold">
        That&apos;s {realMeta.article} {realMeta.label} account
      </h2>

      <div className="radar-ban w" role="alert">
        <span aria-hidden="true">⚠</span>
        <span>
          You chose <b>{chosenMeta.label}</b>, but{" "}
          <b>{pendingSession.user.username}</b> is registered as{" "}
          <b>{realMeta.label}</b>. Access always follows the account, not the
          choice.
        </span>
      </div>

      <button
        type="button"
        onClick={onConfirmMismatch}
        className="radar-go"
        style={{ "--acc": realMeta.accent } as CSSProperties}
      >
        <span>Continue as {realMeta.label}</span>
        <span className="text-[22px]" aria-hidden="true">
          →
        </span>
      </button>

      <button
        type="button"
        onClick={onChooseDifferentRole}
        className="radar-sec mt-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]"
      >
        Choose a different role
      </button>

      <button
        type="button"
        onClick={onUseAnotherAccount}
        className="radar-sec subtle mt-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]"
      >
        Use another account
      </button>
    </div>
  );
}

export default function TerminalStates(props: TerminalStatesProps) {
  const [showPassword, setShowPassword] = useState(false);

  const selectedMeta = ROLE_BY_ID[props.selectedRole];
  const chipLabel =
    props.phase === "first_login" && props.pendingSession
      ? `${ROLE_BY_ID[props.pendingSession.user.role].chipLabel} · ${props.pendingSession.user.agency.toUpperCase()}`
      : selectedMeta.chipLabel;

  const terminalAccentStyle =
    props.phase === "first_login" && props.pendingSession
      ? ({
          "--acc": ROLE_BY_ID[props.pendingSession.user.role].accent,
        } as CSSProperties)
      : undefined;

  return (
    <section
      className="radar-term"
      aria-label="Sign in"
      style={terminalAccentStyle}
    >
      <span className="radar-c c1" aria-hidden="true" />
      <span className="radar-c c2" aria-hidden="true" />
      <span className="radar-c c3" aria-hidden="true" />
      <span className="radar-c c4" aria-hidden="true" />

      <div className="flex items-center justify-between gap-2">
        <span className="radar-k">ACCESS TERMINAL</span>
        <span className="radar-chip">{chipLabel}</span>
      </div>

      {props.mockMode ? (
        <MockModeView
          selectedRole={props.selectedRole}
          onDemoSignIn={props.onDemoSignIn}
        />
      ) : props.phase === "locked" ? (
        <LockedView
          lockRemaining={props.lockRemaining}
          lockTotal={props.lockTotal}
        />
      ) : props.phase === "signing_in" ? (
        <SigningInView
          signingStep={props.signingStep}
          signingTargetLabel={props.signingTargetLabel}
        />
      ) : props.phase === "mismatch" && props.pendingSession ? (
        <MismatchView
          selectedRole={props.selectedRole}
          pendingSession={props.pendingSession}
          onConfirmMismatch={props.onConfirmMismatch}
          onChooseDifferentRole={props.onChooseDifferentRole}
          onUseAnotherAccount={props.onUseAnotherAccount}
        />
      ) : props.phase === "first_login" && props.pendingSession ? (
        <div className="flex flex-1 flex-col">
          <h2 className="mt-4 mb-1 text-[22px] leading-[28px] font-semibold">
            Set your own password
          </h2>
          <p className="mb-4 text-[13px] leading-[18px] text-[#9aa0b0]">
            You signed in with a temporary password. Choose a new one to
            continue.
          </p>
          <ChangePasswordForm
            variant="radar"
            initialCurrentPassword={props.tempPassword}
            authToken={props.pendingSession.accessToken}
            submitLabel="Save and continue"
            onSuccess={props.onPasswordChanged}
          />
        </div>
      ) : (
        <form onSubmit={props.onSubmit} className="flex flex-1 flex-col">
          <h2 className="mt-4 mb-1 text-[28px] leading-[34px] font-semibold lg:mt-[26px] lg:text-[32px] lg:leading-[40px]">
            {props.isExpired ? "Welcome back" : "Sign in"}
          </h2>

          {props.errorState ? (
            <div className="radar-ban e" role="alert">
              <span aria-hidden="true">⚠</span>
              <span>{props.errorState.message}</span>
            </div>
          ) : props.isExpired ? (
            <div className="radar-ban i" role="status">
              <span aria-hidden="true">ⓘ</span>
              <span>
                You were signed out after 30 minutes of no activity.{" "}
                {props.expiredNextLabel ? (
                  <>
                    Sign in to return to <b>{props.expiredNextLabel}</b>.
                  </>
                ) : (
                  "Sign in to continue."
                )}
              </span>
            </div>
          ) : (
            <p className="mt-0 mb-5 text-[#9aa0b0] lg:mb-[34px]">
              Use the account your administrator gave you.
            </p>
          )}

          <label htmlFor="radar-login-email" className="radar-k">
            EMAIL
          </label>
          <div
            className={`radar-fld ${props.errorState?.markFieldsInvalid ? "bad" : ""}`}
          >
            <input
              id="radar-login-email"
              type="email"
              required
              autoComplete="email"
              placeholder="name@agency.org"
              value={props.email}
              onChange={(e) => props.onEmailChange(e.target.value)}
              aria-invalid={props.errorState?.markFieldsInvalid ? true : undefined}
              className="radar-input"
            />
          </div>

          <div className="flex items-center justify-between">
            <label htmlFor="radar-login-password" className="radar-k">
              PASSWORD
            </label>
            <Link
              href="/forgot-password"
              className="text-[13px] font-semibold no-underline hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]"
              style={{ color: "var(--acc)" }}
            >
              Forgot?
            </Link>
          </div>
          <div
            className={`radar-fld ${props.errorState?.markFieldsInvalid ? "bad" : ""}`}
          >
            <input
              id="radar-login-password"
              type={showPassword ? "text" : "password"}
              required
              autoComplete="current-password"
              placeholder="••••••••••"
              value={props.password}
              onChange={(e) => props.onPasswordChange(e.target.value)}
              aria-invalid={props.errorState?.markFieldsInvalid ? true : undefined}
              className="radar-input"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]"
              style={{ color: "var(--acc)" }}
            >
              {showPassword ? "HIDE" : "SHOW"}
            </button>
          </div>

          <label className="mt-[-4px] mb-5 flex cursor-pointer items-center gap-[10px] text-[14px] text-[#b6bccb] select-none lg:mb-[26px]">
            <input
              type="checkbox"
              checked={props.remember}
              onChange={(e) => props.onRememberChange(e.target.checked)}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="flex h-[18px] w-[18px] shrink-0 items-center justify-center border-[1.5px] transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--acc)]"
              style={{
                borderColor: props.remember ? "var(--acc)" : "#3a3f4d",
                background: props.remember
                  ? "color-mix(in srgb, var(--acc) 22%, transparent)"
                  : "transparent",
                color: "var(--acc)",
              }}
            >
              {props.remember ? (
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M2 6l3 3 5-6" />
                </svg>
              ) : null}
            </span>
            <span>Keep me signed in on this device</span>
          </label>

          <button type="submit" className="radar-go mb-5">
            <span>Sign in</span>
            <span className="text-[22px]" aria-hidden="true">
              →
            </span>
          </button>

          <TerminalFooter />
        </form>
      )}
    </section>
  );
}
