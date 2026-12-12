"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, ChevronRight, LogOut, Menu } from "lucide-react";
import { MOCK_MODE } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useOperationsData } from "@/lib/operations-context";
import ThemeToggle, { useAppTheme } from "./ThemeToggle";

function useClock() {
  const [now, setNow] = useState("");
  useEffect(() => {
    function tick() {
      setNow(new Date().toLocaleTimeString(undefined, { hour12: false }));
    }
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function initials(display: string): string {
  const name = display.split("@")[0] ?? display;
  const parts = name.split(/[._\-\s]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2);
  return letters.toUpperCase();
}

export default function ConsoleTopbar({ onMenuClick }: { onMenuClick?: () => void } = {}) {
  const { user, logout } = useAuth();
  const { recommendations, sentAlerts, wsStatus } = useOperationsData();
  const [theme, toggleTheme] = useAppTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const clock = useClock();

  const criticalCount = recommendations.filter(
    (r) => r.severity >= 0.85 && r.status === "pending"
  ).length;
  const highCount = recommendations.filter(
    (r) => r.severity >= 0.5 && r.severity < 0.85 && r.status === "pending"
  ).length;
  const pendingAlertsCount =
    sentAlerts.length > 0 ? sentAlerts.length : criticalCount + highCount;
  const live = wsStatus === "live";

  useEffect(() => {
    if (!menuOpen) return;
    function onDocMouseDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const displayName = user?.name || user?.username || "Operator";
  const roleLabel = (user?.role ?? "viewer").toUpperCase();

  return (
    <header className="relative z-40 flex h-14 shrink-0 items-center gap-3 border-b border-[var(--cmd-border)] bg-[var(--cmd-surface)] px-3 sm:gap-[18px] sm:px-5">
      <div className="flex min-w-0 items-center gap-2.5 sm:gap-[14px]">
        <button
          type="button"
          onClick={onMenuClick}
          aria-label="Toggle navigation"
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-console-on-surface-variant hover:bg-console-surface-container md:hidden"
        >
          <Menu className="h-[18px] w-[18px]" strokeWidth={1.75} />
        </button>

        <Link
          href="/command"
          className="flex items-center gap-2.5 font-bold text-[18px] text-console-on-surface no-underline"
        >
          <span
            className="flex h-8 w-8 items-center justify-center rounded-lg"
            style={{
              background: "color-mix(in srgb, var(--acc) 22%, var(--cmd-surface-elevated))",
              color: "var(--acc)",
            }}
          >
            <svg
              width="20"
              height="20"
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
          </span>
          <span>EOC</span>
        </Link>

        <span
          className="hidden font-console-data-tabular text-[14px] text-console-on-surface-variant sm:inline"
          suppressHydrationWarning
        >
          {clock}
        </span>

        <span
          className="hidden h-6 items-center gap-1.5 rounded-full border px-2.5 font-console-data-tabular text-[12px] tracking-[0.08em] sm:inline-flex"
          style={{
            color: "var(--sev-critical)",
            borderColor: "color-mix(in srgb, var(--sev-critical) 60%, transparent)",
            background: "color-mix(in srgb, var(--sev-critical) 12%, transparent)",
          }}
        >
          <span aria-hidden="true">▲</span> {criticalCount} CRITICAL
        </span>

        <span
          className="hidden h-6 items-center gap-1.5 rounded-full border px-2.5 font-console-data-tabular text-[12px] tracking-[0.08em] md:inline-flex"
          style={{
            color: "var(--sev-high)",
            borderColor: "color-mix(in srgb, var(--sev-high) 60%, transparent)",
            background: "color-mix(in srgb, var(--sev-high) 12%, transparent)",
          }}
        >
          <span aria-hidden="true">↑</span> {highCount} HIGH
        </span>
      </div>

      {/* Placeholder search box (Design G) */}
      <div className="ml-4 hidden h-9 max-w-[420px] flex-1 items-center justify-between rounded-lg border border-[var(--cmd-border-strong)] bg-[var(--cmd-surface-elevated)] px-3 lg:flex">
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="Search incidents, people, places"
          placeholder="Search incidents, people, places"
          className="w-full min-w-0 border-0 bg-transparent text-[14px] text-console-on-surface placeholder:text-console-outline focus:outline-none"
        />
        <span className="ml-2 shrink-0 rounded border border-console-outline-variant/60 px-1.5 font-console-data-tabular text-[12px] text-console-outline">
          Ctrl K
        </span>
      </div>

      <div className="flex-1" />

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
        {MOCK_MODE ? (
          <span
            role="status"
            className="inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 font-console-data-tabular text-[12px] tracking-[0.08em]"
            style={{
              color: "var(--sev-moderate)",
              borderColor: "color-mix(in srgb, var(--sev-moderate) 60%, transparent)",
              background: "color-mix(in srgb, var(--sev-moderate) 12%, transparent)",
            }}
          >
            <span
              className="inline-block h-[7px] w-[7px] rounded-full"
              style={{ background: "var(--sev-moderate)" }}
              aria-hidden="true"
            />
            DEMO
          </span>
        ) : (
          <span
            role="status"
            className="inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 font-console-data-tabular text-[11px] uppercase tracking-[0.08em]"
            style={{
              color: live ? "var(--sev-low)" : "var(--sev-moderate)",
              borderColor: live ? "var(--sev-low)" : "var(--sev-moderate)",
              background: `color-mix(in srgb, ${live ? "var(--sev-low)" : "var(--sev-moderate)"} 12%, transparent)`,
            }}
            suppressHydrationWarning
          >
            <span
              className="inline-block h-[7px] w-[7px] rounded-full"
              style={{
                background: "currentColor",
                animation: live ? "livePulse 2.4s ease-out infinite" : undefined,
              }}
              aria-hidden="true"
            />
            {live ? "Live" : wsStatus}
          </span>
        )}

        <Link
          href="/alerts"
          aria-label={
            pendingAlertsCount > 0
              ? `Notifications, ${pendingAlertsCount} alerts`
              : "Notifications"
          }
          className="relative flex h-9 w-9 items-center justify-center rounded-lg text-console-on-surface-variant transition-colors hover:bg-console-surface-container"
        >
          <Bell className="h-[20px] w-[20px]" strokeWidth={1.75} />
          {pendingAlertsCount > 0 && (
            <span
              className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-console-data-tabular text-[11px] font-semibold text-white"
              style={{ background: "var(--sev-critical)" }}
            >
              {pendingAlertsCount}
            </span>
          )}
        </Link>

        <ThemeToggle />

        {user && (
          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Account menu"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="flex cursor-pointer items-center gap-2.5 border-0 border-l border-[var(--cmd-border)] bg-transparent py-1 pr-1.5 pl-3 text-left text-console-on-surface hover:opacity-90 sm:pl-4"
            >
              <span
                className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-[13px] font-semibold text-console-on-surface"
                style={{
                  background: "color-mix(in srgb, var(--acc) 25%, var(--cmd-surface-elevated))",
                }}
                aria-hidden="true"
              >
                {initials(displayName)}
              </span>
              <span className="hidden leading-[16px] sm:block">
                <span className="block max-w-[140px] truncate text-[14px] font-semibold">
                  {displayName}
                </span>
                <span
                  className="block font-console-data-tabular text-[11px] tracking-[0.12em]"
                  style={{ color: "var(--acc)" }}
                >
                  {roleLabel} ▾
                </span>
              </span>
            </button>

            {menuOpen && (
              <div
                role="menu"
                aria-label="Account options"
                className="absolute top-[calc(100%+8px)] right-0 z-50 w-[260px] rounded-xl border border-[var(--cmd-border-strong)] bg-[var(--cmd-surface)] p-2 shadow-2xl"
              >
                <div className="mb-1.5 border-b border-[var(--cmd-border)] px-3 pt-2.5 pb-3">
                  <div className="font-semibold text-console-on-surface">{displayName}</div>
                  <div className="truncate text-[13px] text-console-on-surface-variant">
                    {user.username}
                  </div>
                  <span
                    className="mt-2 inline-flex h-6 items-center rounded-full border px-2.5 font-console-data-tabular text-[11px] tracking-[0.08em]"
                    style={{
                      color: "var(--acc)",
                      borderColor: "color-mix(in srgb, var(--acc) 55%, transparent)",
                      background: "color-mix(in srgb, var(--acc) 12%, transparent)",
                    }}
                  >
                    {roleLabel}
                  </span>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    router.push("/settings");
                  }}
                  className="flex h-10 w-full cursor-pointer items-center justify-between rounded-lg px-3 text-[14px] text-console-on-surface hover:bg-console-surface-container"
                >
                  <span>Your profile</span>
                  <ChevronRight className="h-4 w-4 text-console-outline" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => toggleTheme()}
                  className="flex h-10 w-full cursor-pointer items-center justify-between rounded-lg px-3 text-[14px] text-console-on-surface hover:bg-console-surface-container"
                >
                  <span>Theme</span>
                  <span className="font-console-data-tabular text-[12px] text-console-outline">
                    {theme.toUpperCase()} ▾
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    router.push("/settings");
                  }}
                  className="flex h-10 w-full cursor-pointer items-center justify-between rounded-lg px-3 text-[14px] text-console-on-surface hover:bg-console-surface-container"
                >
                  <span>Change password</span>
                  <ChevronRight className="h-4 w-4 text-console-outline" aria-hidden="true" />
                </button>

                {user.role === "admin" && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      router.push("/audit");
                    }}
                    className="flex h-10 w-full cursor-pointer items-center justify-between rounded-lg px-3 text-[14px] text-console-on-surface hover:bg-console-surface-container"
                  >
                    <span>Audit log</span>
                    <ChevronRight className="h-4 w-4 text-console-outline" aria-hidden="true" />
                  </button>
                )}

                <div className="my-1.5 h-px bg-[var(--cmd-border)]" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    logout();
                  }}
                  className="flex h-10 w-full cursor-pointer items-center justify-between rounded-lg px-3 text-[14px] font-medium hover:bg-console-surface-container"
                  style={{ color: "var(--sev-critical)" }}
                >
                  <span>Sign out</span>
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
