"use client";

import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import RadarBackdrop from "@/components/login/RadarBackdrop";

export interface RadarBigWord {
  id: string;
  label: string;
  description: string;
}

interface RadarAuthShellProps {
  accent: string;
  flashTick?: number;
  kicker: string;
  words: readonly RadarBigWord[];
  activeWordId: string;
  terminalLabel: string;
  terminalAriaLabel: string;
  chip: string;
  aside?: ReactNode;
  // On narrow screens the panel sits above the terminal when it is a choice
  // the form depends on, below it when it is only information.
  asideBeforeTerminal?: boolean;
  children: ReactNode;
}

// The sign-in page's Radar frame, shared by the other public auth pages:
// backdrop, big headline on the left, the access terminal on the right,
// an optional panel bottom-left, and the live-feeds status line.
export default function RadarAuthShell({
  accent,
  flashTick = 0,
  kicker,
  words,
  activeWordId,
  terminalLabel,
  terminalAriaLabel,
  chip,
  aside,
  asideBeforeTerminal = false,
  children,
}: RadarAuthShellProps) {
  return (
    <main className="radar-pg" style={{ "--acc": accent } as CSSProperties}>
      <RadarBackdrop flashTick={flashTick} />

      <div className="radar-layout">
        <header className="radar-stage">
          <Link
            href="/login"
            className="radar-brand focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--acc)]"
          >
            <svg
              width="26"
              height="26"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M2 12h4l2-6 3 12 3-9 2 3h6" />
            </svg>
            <span>EOC Console</span>
          </Link>

          <div className="radar-k mt-6 lg:mt-[56px]">{kicker}</div>

          <div className="radar-big" aria-live="polite">
            {words.map((w) => (
              <div
                key={w.id}
                className={`radar-big-item ${w.id === activeWordId ? "is-active" : ""}`}
                aria-hidden={w.id !== activeWordId}
              >
                {w.label}
              </div>
            ))}
          </div>

          <div className="radar-desc">
            {words.map((w) => (
              <div
                key={w.id}
                className={`radar-desc-item ${w.id === activeWordId ? "is-active" : ""}`}
                aria-hidden={w.id !== activeWordId}
              >
                {w.description}
              </div>
            ))}
          </div>
        </header>

        {aside && asideBeforeTerminal ? <div className="radar-sw">{aside}</div> : null}

        <section className="radar-term dense" aria-label={terminalAriaLabel}>
          <span className="radar-c c1" aria-hidden="true" />
          <span className="radar-c c2" aria-hidden="true" />
          <span className="radar-c c3" aria-hidden="true" />
          <span className="radar-c c4" aria-hidden="true" />

          <div className="flex items-center justify-between gap-2">
            <span className="radar-k">{terminalLabel}</span>
            <span className="radar-chip">{chip}</span>
          </div>

          {children}
        </section>

        {aside && !asideBeforeTerminal ? <div className="radar-sw">{aside}</div> : null}

        <footer className="radar-status radar-k">
          <span>
            <i className="radar-dot" aria-hidden="true" />3 FEEDS LIVE · USGS ·
            OPEN-METEO · GDACS
          </span>
          <span>EVERY REQUEST REVIEWED BY AN ADMINISTRATOR</span>
        </footer>
      </div>
    </main>
  );
}

export interface FlowStep {
  label: string;
  detail: string;
}

// "What happens next" panel: the steps after a request, ticking off as they
// complete on this page (only the first step can complete here).
export function RadarFlow({
  title,
  steps,
  doneCount,
}: {
  title: string;
  steps: readonly FlowStep[];
  doneCount: number;
}) {
  return (
    <div>
      <div className="radar-k">{title}</div>
      <ol className="radar-flow">
        {steps.map((step, idx) => {
          const done = idx < doneCount;
          const active = idx === doneCount;
          return (
            <li key={step.label} className={`radar-flow-item ${done ? "is-done" : active ? "is-active" : ""}`}>
              <span aria-hidden="true" className={`radar-sd ${done ? "d1" : active ? "d2" : "d3"}`}>
                {done ? "✓" : idx + 1}
              </span>
              <span className="min-w-0">
                <b>{step.label}</b>
                <span className="radar-opt-s">{step.detail}</span>
              </span>
              <span className="sr-only">{done ? " (done)" : active ? " (next)" : ""}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function RadarBackToSignIn() {
  return (
    <p className="mt-auto border-t border-[#232733] pt-4 text-[13px] leading-[19px] text-[#8a90a0]">
      Already have an account?{" "}
      <Link
        href="/login"
        className="text-[#b6bccb] underline-offset-2 hover:text-white hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]"
      >
        Back to sign in
      </Link>
      . Citizens can use the{" "}
      <Link
        href="/citizen"
        className="text-[#b6bccb] underline-offset-2 hover:text-white hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]"
      >
        public help chat
      </Link>{" "}
      without an account.
    </p>
  );
}
