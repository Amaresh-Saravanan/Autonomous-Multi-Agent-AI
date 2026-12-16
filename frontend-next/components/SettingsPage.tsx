"use client";

import { useEffect, useState } from "react";
import { Check, LogOut } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { logoutAll } from "@/lib/api";
import AlertChannelsCard from "./AlertChannelsCard";
import ChangePasswordForm from "./ChangePasswordForm";

// Settings (tracker 3.11.6.11, UX_DESIGN §3.3), "cards" redesign (glass
// look): profile, preferences (theme with preview tiles, command layout
// reset), password change with a strength hint, alert destinations (email
// and webhooks per agency), log out, and sign out of every device.

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 p-5 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";

type Theme = "dark" | "light";
const THEMES: { id: Theme; label: string; bg: string; accent: string; bar: string }[] = [
  { id: "dark", label: "Dark", bg: "#070c1c", accent: "#8ea8ff", bar: "rgba(127,139,181,0.3)" },
  { id: "light", label: "Light", bg: "#eef1ff", accent: "#3b5bdb", bar: "rgba(59,91,219,0.2)" },
];

// Same storage and attribute as ThemeToggle in the top bar, so both agree.
function applyTheme(theme: Theme) {
  document.documentElement.setAttribute("data-theme", theme);
  try {
    localStorage.setItem("theme", theme);
  } catch {
    /* localStorage unavailable — theme just won't persist */
  }
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b border-[#8ea8ff]/7 py-2 text-[13px] last:border-0">
      <span className="text-[#a9b4d6]">{label}</span>
      <span className="font-mono">{value}</span>
    </div>
  );
}

export default function SettingsPage() {
  const { user, token, logout } = useAuth();
  const [theme, setTheme] = useState<Theme>("dark");
  const [signOutError, setSignOutError] = useState<string | null>(null);

  async function signOutEverywhere() {
    if (!window.confirm("Sign out on every device, this one included?")) return;
    try {
      await logoutAll(token);
      logout();
    } catch {
      setSignOutError("Couldn't sign out the other devices. Try again.");
    }
  }

  useEffect(() => {
    const stored = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(stored);
  }, []);

  function pickTheme(t: Theme) {
    setTheme(t);
    applyTheme(t);
  }

  function resetLayout() {
    try {
      localStorage.removeItem("dashboardLayout.v1");
    } catch {
      /* localStorage unavailable */
    }
    window.location.href = "/command";
  }

  if (!user) return null;

  return (
    <div className="h-full overflow-y-auto bg-[#070c1c] bg-[radial-gradient(ellipse_at_10%_0%,rgba(168,85,247,0.07),transparent_40%),radial-gradient(ellipse_at_90%_10%,rgba(142,168,255,0.12),transparent_50%)] px-6 py-5 text-[#eef1ff]">
      <h1 className="text-2xl font-bold">Settings</h1>
      <p className="mb-4 text-xs text-[#a9b4d6]">Your profile, how the console looks and your password.</p>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <section className={GLASS}>
            <h2 className="mb-2 text-sm font-semibold">Profile</h2>
            <Row label="Username" value={user.username} />
            <Row label="Role" value={user.role} />
            <Row label="Agency" value={user.agency} />
          </section>

          <section className={`${GLASS} flex flex-col gap-3`}>
            <h2 className="text-sm font-semibold">Preferences</h2>
            <div className="text-xs text-[#a9b4d6]" id="theme-label">
              Theme
            </div>
            <div role="radiogroup" aria-labelledby="theme-label" className="flex gap-2.5">
              {THEMES.map((t) => {
                const on = theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => pickTheme(t.id)}
                    className={`flex-1 rounded-2xl border-2 p-2.5 text-left ${on ? "border-[#8ea8ff]" : "border-[#8ea8ff]/20 hover:border-[#8ea8ff]/50"}`}
                    style={{ background: t.bg }}
                  >
                    <span className="mb-2 flex gap-1" aria-hidden>
                      <i className="h-9 w-6 rounded-md" style={{ background: t.bar }} />
                      <span className="flex flex-1 flex-col gap-1">
                        <i className="h-2 rounded" style={{ background: t.bar }} />
                        <i className="h-6 rounded-md opacity-60" style={{ background: t.accent }} />
                      </span>
                    </span>
                    <span className="flex items-center gap-1 text-xs font-semibold" style={{ color: t.accent }}>
                      {on && <Check size={12} />} {t.label}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between pt-1 text-[13px]">
              <span className="text-[#a9b4d6]">Command dashboard layout</span>
              <button
                type="button"
                onClick={resetLayout}
                className="inline-flex min-h-9 items-center rounded-xl border border-[#8ea8ff]/25 bg-[#8ea8ff]/10 px-3.5 text-xs font-medium hover:bg-[#8ea8ff]/20"
              >
                Reset to default
              </button>
            </div>
          </section>
        </div>

        <div className="flex flex-col gap-4">
          <section className={GLASS}>
            <h2 className="mb-3 text-sm font-semibold">Change password</h2>
            <ChangePasswordForm showStrength />
          </section>
          <AlertChannelsCard />
        </div>
      </div>

      <div className="mt-4">
        <button
          type="button"
          onClick={logout}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#f87171]/40 bg-[#f87171]/10 px-4 text-xs font-medium text-[#fca5a5] hover:bg-[#f87171]/20"
        >
          <LogOut size={14} /> Log out
        </button>
        <button
          type="button"
          onClick={signOutEverywhere}
          className="ml-2 inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#8ea8ff]/25 bg-white/5 px-4 text-xs font-medium hover:bg-white/10"
        >
          Sign out of all devices
        </button>
        {signOutError && (
          <p role="alert" className="mt-2 text-xs text-[#fca5a5]">
            {signOutError}
          </p>
        )}
      </div>
    </div>
  );
}
