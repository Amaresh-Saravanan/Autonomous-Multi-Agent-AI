"use client";

import type { CSSProperties } from "react";
import { useAuth } from "@/lib/auth-context";
import { ROLE_BY_ID } from "@/lib/auth-ui";
import ChangePasswordForm from "./ChangePasswordForm";

// Shown instead of the console while the account still has an admin-issued
// temporary password (the API refuses every other call until it is changed).
export default function ForcePasswordChange() {
  const { user, logout } = useAuth();
  const roleMeta = ROLE_BY_ID[user?.role ?? "operator"];
  const chipText = user?.agency
    ? `${roleMeta.chipLabel} · ${user.agency.toUpperCase()}`
    : roleMeta.chipLabel;

  return (
    <div
      className="radar-pg flex min-h-dvh items-center justify-center px-4 py-10"
      style={{ "--acc": roleMeta.accent } as CSSProperties}
    >
      <div className="radar-bg-clip" aria-hidden="true">
        <div className="radar-wash" />
      </div>
      <div className="radar-tl" aria-hidden="true" />

      <section
        aria-label="Set your own password"
        className="radar-term relative z-20 !static !w-full max-w-[440px]"
      >
        <span className="radar-c c1" aria-hidden="true" />
        <span className="radar-c c2" aria-hidden="true" />
        <span className="radar-c c3" aria-hidden="true" />
        <span className="radar-c c4" aria-hidden="true" />

        <div className="flex items-center justify-between gap-2">
          <span className="radar-k">ACCESS TERMINAL</span>
          <span className="radar-chip">{chipText}</span>
        </div>

        <h1 className="mt-4 mb-1 text-[22px] leading-[28px] font-semibold text-[#e1e2ec]">
          Set your own password
        </h1>
        <p className="mb-4 text-[13px] leading-[18px] text-[#9aa0b0]">
          You signed in with a temporary password. Choose a new one to continue.
        </p>

        <ChangePasswordForm variant="radar" submitLabel="Save and continue" />

        <button
          type="button"
          onClick={logout}
          className="radar-sec subtle mt-4"
        >
          Sign out
        </button>
      </section>
    </div>
  );
}
