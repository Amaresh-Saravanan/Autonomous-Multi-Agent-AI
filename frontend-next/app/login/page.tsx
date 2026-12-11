"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { DEMO_ROLES, MOCK_MODE, type DemoRole } from "@/lib/api";
import ThemeToggle from "@/components/ThemeToggle";

// Dedicated login page (tracker 3.11.2) — split-screen per UX_DESIGN.md
// §3.1, replaces the old in-dashboard LoginOverlay gate. Successful login
// redirects to /command for every role; role-specific landing pages
// (medical -> /medical, field coordinator -> /routes) are noted in the
// spec as a future default once those pages exist (tracker 3.11.6).
// Demo mode lands each role on its usual page; real sign-in is unchanged.
const DEMO_LANDING: Record<DemoRole, string> = {
  admin: "/command",
  operator: "/recommendations",
  viewer: "/alerts",
};

export default function LoginPage() {
  const { user, login, loginDemo, loginError } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user) router.replace(MOCK_MODE ? DEMO_LANDING[user.role] : "/command");
  }, [user, router]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    await login(email, password);
    setSubmitting(false);
  }

  if (user) return null;

  return (
    <div className="relative flex min-h-screen w-screen" style={{ background: "var(--bg-base)" }}>
      <div className="absolute right-4 top-4 z-20">
        <ThemeToggle />
      </div>
      {/* Mission visual — decorative only, no live map data on a public route */}
      <div className="relative hidden flex-1 items-center justify-center overflow-hidden border-r border-(--border) lg:flex">
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 30% 40%, rgba(59,130,246,0.18), transparent 55%), radial-gradient(circle at 70% 70%, rgba(239,68,68,0.12), transparent 50%)",
          }}
        />
        <svg className="absolute inset-0 h-full w-full opacity-20" aria-hidden="true">
          <defs>
            <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M 40 0 L 0 0 0 40" fill="none" stroke="var(--border)" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" />
        </svg>
        <div className="relative z-10 min-w-0 max-w-sm px-8 text-center">
          <div className="mb-3 text-xs font-bold tracking-[0.3em] text-(--accent) uppercase">
            EOC Platform
          </div>
          <h1 className="text-2xl font-semibold text-(--text-primary)">
            Autonomous multi-agent disaster response
          </h1>
          <p className="mt-3 text-sm text-(--text-muted)">
            Every recommendation carries evidence and rationale. Humans stay in the loop.
          </p>
        </div>
      </div>

      {/* Form */}
      <div className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="glass-panel w-full max-w-sm p-8">
          <h2 className="text-lg font-semibold text-(--text-primary)">Sign in</h2>
          {MOCK_MODE ? (
            <>
              <p className="mt-1 text-xs text-(--text-muted)">
                Demo mode: pick a role. No account or password needed.
              </p>
              <div className="mt-4 flex flex-col gap-2">
                {DEMO_ROLES.map((role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() => loginDemo(role)}
                    className="cursor-pointer rounded-md border border-(--accent) bg-(--accent)/20 py-2 text-sm font-medium text-(--text-primary) hover:bg-(--accent)/30"
                  >
                    Continue as demo {role[0].toUpperCase() + role.slice(1)}
                  </button>
                ))}
              </div>
            </>
          ) : (
          <>
          <p className="mt-1 text-xs text-(--text-muted)">
            Sign in with your command center email.
          </p>
          <div className="mt-4 min-h-4 text-xs text-(--sev-critical)">
            {loginError}
          </div>
          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <label className="flex w-full flex-col gap-1 text-xs text-(--text-muted)">
              Email
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                type="email"
                required
                autoComplete="email"
                autoFocus
                className="w-full rounded-md border border-(--border) bg-white/5 px-2.5 py-2 text-sm text-(--text-primary)"
              />
            </label>
            <label className="flex w-full flex-col gap-1 text-xs text-(--text-muted)">
              Password
              <input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                type="password"
                required
                autoComplete="current-password"
                className="w-full rounded-md border border-(--border) bg-white/5 px-2.5 py-2 text-sm text-(--text-primary)"
              />
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="mt-1 cursor-pointer rounded-md border border-(--accent) bg-(--accent)/20 py-2 text-sm font-medium text-(--text-primary) hover:bg-(--accent)/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? "Signing in…" : "Log in"}
            </button>
          </form>
          </>
          )}
          <div className="mt-5 flex justify-between text-xs text-(--text-muted)">
            <Link href="/signup" className="hover:text-(--text-primary)">
              Request access
            </Link>
            <Link href="/forgot-password" className="hover:text-(--text-primary)">
              Forgot password?
            </Link>
          </div>
          <Link
            href="/"
            className="mt-3 block text-center text-xs text-(--text-muted) hover:text-(--text-primary)"
          >
            ← Back to home
          </Link>
        </div>
      </div>
    </div>
  );
}
