"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import RadarAuthShell, { RadarBackToSignIn, RadarFlow, type FlowStep } from "@/components/login/RadarAuthShell";
import { postAccessRequest } from "@/lib/api";
import { ROLE_BY_ID } from "@/lib/auth-ui";

// PRD UI-8 / SEC-1. Submitting queues a request for an administrator; no
// account exists until one approves it, and the acknowledgement is identical
// whether or not the email is already registered.

type Requested = "OPERATOR" | "VIEWER";

const LEVELS: ReadonlyArray<{ id: Requested; role: "viewer" | "operator"; key: "1" | "2"; label: string; short: string }> = [
  { id: "VIEWER", role: "viewer", key: "1", label: "Viewer", short: "Read-only" },
  { id: "OPERATOR", role: "operator", key: "2", label: "Operator", short: "Approve / reject recommendations" },
];

const WORDS = LEVELS.map((l) => ({ id: l.id, label: l.label, description: ROLE_BY_ID[l.role].fullDesc }));

const NEXT_STEPS: readonly FlowStep[] = [
  { label: "Request sent", detail: "Queued for your administrator" },
  { label: "Administrator reviews", detail: "They confirm who you are" },
  { label: "Temporary password", detail: "Change it at first sign-in" },
];

function AccessLevelSwitch({
  value,
  onChange,
  disabled,
}: {
  value: Requested;
  onChange: (v: Requested) => void;
  disabled: boolean;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = Math.max(0, LEVELS.findIndex((l) => l.id === value));

  function move(idx: number) {
    const wrapped = (idx + LEVELS.length) % LEVELS.length;
    onChange(LEVELS[wrapped].id);
    refs.current[wrapped]?.focus();
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, idx: number) {
    if (disabled) return;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      move(idx + 1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      move(idx - 1);
    }
  }

  return (
    <div role="radiogroup" aria-label="Access needed">
      <div className="radar-k">ACCESS NEEDED · PRESS 1 OR 2</div>
      <div className="radar-track">
        <span
          className="radar-track-indicator"
          aria-hidden="true"
          style={{ width: `${100 / LEVELS.length}%`, transform: `translateX(${activeIndex * 100}%)` }}
        />
        {LEVELS.map((level, idx) => {
          const active = level.id === value;
          return (
            <button
              key={level.id}
              ref={(el) => {
                refs.current[idx] = el;
              }}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              disabled={disabled}
              onClick={() => onChange(level.id)}
              onKeyDown={(e) => onKeyDown(e, idx)}
              className={`radar-opt ${active ? "is-active" : ""} focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--acc)] disabled:cursor-not-allowed disabled:opacity-70`}
            >
              <span className="radar-kc" aria-hidden="true">
                {level.key}
              </span>
              <span className="min-w-0">
                <b>{level.label}</b>
                <span className="radar-opt-s">{level.short}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function SignupPage() {
  const [name, setName] = useState("");
  const [agency, setAgency] = useState("");
  const [role, setRole] = useState<Requested>("VIEWER");
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error" | "limited">("idle");
  const [flashTick, setFlashTick] = useState(0);

  const locked = state === "sending" || state === "sent";

  function chooseRole(next: Requested) {
    if (locked || next === role) return;
    setRole(next);
    setFlashTick((n) => n + 1);
  }

  // 1 / 2 shortcuts when focus is not in a field, as on the sign-in page.
  useEffect(() => {
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return;
      const level = LEVELS.find((l) => l.key === e.key);
      if (level) chooseRole(level.id);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    try {
      await postAccessRequest({ email, full_name: name, agency_text: agency || undefined, requested_role: role });
      setState("sent");
    } catch (err) {
      setState(String(err).includes("429") ? "limited" : "error");
    }
  }

  const level = LEVELS.find((l) => l.id === role) ?? LEVELS[0];
  const accent = ROLE_BY_ID[level.role].accent;

  return (
    <RadarAuthShell
      accent={accent}
      flashTick={flashTick}
      kicker="REQUESTING ACCESS AS"
      words={WORDS}
      activeWordId={role}
      terminalLabel="ACCESS REQUEST"
      terminalAriaLabel="Request access"
      chip={state === "sent" ? "SENT" : ROLE_BY_ID[level.role].chipLabel}
      aside={<AccessLevelSwitch value={role} onChange={chooseRole} disabled={locked} />}
      asideBeforeTerminal
    >
      {state === "sent" ? (
        <div className="flex flex-1 flex-col">
          <h2 className="mt-4 mb-1 text-[28px] leading-[34px] font-semibold lg:mt-[26px]">Request received</h2>
          <p role="status" className="mt-0 mb-5 text-[14px] leading-[21px] text-[#9aa0b0]">
            If it is approved, your administrator will give you a temporary password and you will be asked to change it
            at first sign-in.
          </p>
          <RadarFlow title="WHAT HAPPENS NEXT" steps={NEXT_STEPS} doneCount={1} />
          <div className="mt-6 flex flex-1 flex-col">
            <RadarBackToSignIn />
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col">
          <h2 className="mt-4 mb-1 text-[28px] leading-[34px] font-semibold lg:mt-[26px]">Request access</h2>

          {state === "error" ? (
            <div className="radar-ban e" role="alert">
              <span aria-hidden="true">⚠</span>
              <span>Could not send the request. Try again, or contact your administrator.</span>
            </div>
          ) : state === "limited" ? (
            <div className="radar-ban e" role="alert">
              <span aria-hidden="true">⚠</span>
              <span>Too many requests. Please wait a few minutes.</span>
            </div>
          ) : (
            <p className="mt-0 mb-5 text-[14px] leading-[21px] text-[#9aa0b0]">
              An administrator reviews every request. You will receive a temporary password from them.
            </p>
          )}

          <label htmlFor="signup-name" className="radar-k">
            FULL NAME
          </label>
          <div className="radar-fld">
            <input
              id="signup-name"
              required
              minLength={2}
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              placeholder="Priya Raman"
              className="radar-input"
            />
          </div>

          <label htmlFor="signup-agency" className="radar-k">
            AGENCY <span className="text-[#5f6575]">· OPTIONAL</span>
          </label>
          <div className="radar-fld">
            <input
              id="signup-agency"
              maxLength={200}
              value={agency}
              onChange={(e) => setAgency(e.target.value)}
              autoComplete="organization"
              placeholder="District EOC, hospital, university"
              className="radar-input"
            />
          </div>

          <label htmlFor="signup-email" className="radar-k">
            WORK EMAIL
          </label>
          <div className="radar-fld">
            <input
              id="signup-email"
              required
              type="email"
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              placeholder="name@agency.org"
              className="radar-input"
            />
          </div>

          <button type="submit" disabled={state === "sending"} className="radar-go mt-2 mb-5">
            <span>{state === "sending" ? "Sending…" : `Request ${level.label} access`}</span>
            <span className="text-[22px]" aria-hidden="true">
              →
            </span>
          </button>

          <RadarBackToSignIn />
        </form>
      )}
    </RadarAuthShell>
  );
}
