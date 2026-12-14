"use client";

import { useState, type FormEvent } from "react";
import RadarAuthShell, { RadarBackToSignIn, RadarFlow, type FlowStep } from "@/components/login/RadarAuthShell";
import { postResetRequest } from "@/lib/api";

// PRD UI-8. No email service is part of v1, so a reset is a request that an
// administrator fulfils with a temporary password. The acknowledgement is the
// same whether or not the account exists.

const ACCENT = "#f2c744";

const WORDS = [
  {
    id: "reset",
    label: "Reset",
    description:
      "Locked out? Send a reset request. An administrator confirms it's you and issues a temporary password.",
  },
] as const;

const NEXT_STEPS: readonly FlowStep[] = [
  { label: "Request sent", detail: "Goes to your administrator" },
  { label: "Identity confirmed", detail: "Through your agency's usual channel" },
  { label: "Set a new password", detail: "Sign in with the temporary one" },
];

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error" | "limited">("idle");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    try {
      await postResetRequest(email);
      setState("sent");
    } catch (err) {
      setState(String(err).includes("429") ? "limited" : "error");
    }
  }

  return (
    <RadarAuthShell
      accent={ACCENT}
      kicker="PASSWORD"
      words={WORDS}
      activeWordId="reset"
      terminalLabel="RESET REQUEST"
      terminalAriaLabel="Reset your password"
      chip={state === "sent" ? "SENT" : "NO EMAIL NEEDED"}
      aside={<RadarFlow title="WHAT HAPPENS NEXT" steps={NEXT_STEPS} doneCount={state === "sent" ? 1 : 0} />}
    >
      {state === "sent" ? (
        <div className="flex flex-1 flex-col">
          <h2 className="mt-4 mb-1 text-[28px] leading-[34px] font-semibold lg:mt-[26px]">Request sent</h2>
          <div className="radar-ban i" role="status">
            <span aria-hidden="true">ⓘ</span>
            <span>
              If that email belongs to an account, a reset request has been sent to your administrator. They will contact
              you through your agency&apos;s usual channel.
            </span>
          </div>
          <p className="mt-0 mb-5 text-[14px] leading-[21px] text-[#9aa0b0]">
            When you get the temporary password, sign in with it. You&apos;ll be asked to choose your own right away.
          </p>
          <div className="mt-2 flex flex-1 flex-col">
            <RadarBackToSignIn />
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-1 flex-col">
          <h2 className="mt-4 mb-1 text-[28px] leading-[34px] font-semibold lg:mt-[26px] lg:text-[32px] lg:leading-[40px]">
            Reset your password
          </h2>

          {state === "error" ? (
            <div className="radar-ban e" role="alert">
              <span aria-hidden="true">⚠</span>
              <span>Could not send the request. Contact your administrator directly.</span>
            </div>
          ) : state === "limited" ? (
            <div className="radar-ban e" role="alert">
              <span aria-hidden="true">⚠</span>
              <span>Too many requests. Please wait a few minutes.</span>
            </div>
          ) : (
            <p className="mt-0 mb-5 text-[14px] leading-[21px] text-[#9aa0b0] lg:mb-[34px]">
              An administrator will issue a temporary password after confirming your identity.
            </p>
          )}

          <label htmlFor="reset-email" className="radar-k">
            WORK EMAIL
          </label>
          <div className="radar-fld">
            <input
              id="reset-email"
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
            <span>{state === "sending" ? "Sending…" : "Request reset"}</span>
            <span className="text-[22px]" aria-hidden="true">
              →
            </span>
          </button>

          <p className="mb-5 text-[13px] leading-[19px] text-[#8a90a0]">
            Locked out after too many tries? The lock lifts by itself. You can also ask another administrator to reset
            your password.
          </p>

          <RadarBackToSignIn />
        </form>
      )}
    </RadarAuthShell>
  );
}
