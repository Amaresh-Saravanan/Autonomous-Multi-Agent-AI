"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Map,
  Bell,
  TriangleAlert,
  ClipboardCheck,
  Package,
  Route as RouteIcon,
  HeartPulse,
  Users,
  Radio,
  Bot,
  FileText,
  KeyRound,
  SlidersHorizontal,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import type { CurrentUser } from "@/lib/types";

const ROLE_RANK: Record<CurrentUser["role"], number> = { viewer: 0, operator: 1, admin: 2 };

type NavGroup = "Operations" | "Resources" | "System";

interface NavItem {
  href: string;
  label: string;
  minRole: CurrentUser["role"];
  icon: LucideIcon;
  group: NavGroup;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/command", label: "Command", minRole: "viewer", icon: LayoutDashboard, group: "Operations" },
  { href: "/map", label: "Map", minRole: "viewer", icon: Map, group: "Operations" },
  { href: "/alerts", label: "Alerts", minRole: "viewer", icon: Bell, group: "Operations" },
  { href: "/incidents", label: "Incidents", minRole: "viewer", icon: TriangleAlert, group: "Operations" },
  { href: "/recommendations", label: "Recommendations", minRole: "viewer", icon: ClipboardCheck, group: "Operations" },
  { href: "/resources", label: "Resources", minRole: "viewer", icon: Package, group: "Resources" },
  { href: "/routes", label: "Routes", minRole: "viewer", icon: RouteIcon, group: "Resources" },
  { href: "/medical", label: "Medical", minRole: "viewer", icon: HeartPulse, group: "Resources" },
  { href: "/citizens", label: "Citizens", minRole: "viewer", icon: Users, group: "Resources" },
  { href: "/data-sources", label: "Data Sources", minRole: "viewer", icon: Radio, group: "System" },
  { href: "/agents", label: "Agents", minRole: "operator", icon: Bot, group: "System" },
  { href: "/audit", label: "Audit", minRole: "admin", icon: FileText, group: "System" },
  { href: "/access", label: "Access", minRole: "admin", icon: KeyRound, group: "System" },
  { href: "/settings", label: "Settings", minRole: "viewer", icon: SlidersHorizontal, group: "System" },
];

const GROUPS: NavGroup[] = ["Operations", "Resources", "System"];

export default function Sidebar({
  mobileOpen = false,
  onClose,
}: {
  mobileOpen?: boolean;
  onClose?: () => void;
}) {
  const { user } = useAuth();
  const pathname = usePathname();
  if (!user) return null;

  const visible = NAV_ITEMS.filter((item) => ROLE_RANK[user.role] >= ROLE_RANK[item.minRole]);

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <nav
        aria-label="Main"
        className={`fixed inset-y-0 left-0 z-40 flex w-[232px] shrink-0 flex-col border-r border-[var(--cmd-border)] bg-[var(--cmd-surface)] transition-transform duration-200 md:static md:z-20 md:w-16 md:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center gap-3 border-b border-[var(--cmd-border)] p-3 md:hidden">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--cmd-border-strong)] bg-[var(--cmd-surface-elevated)]"
            style={{ color: "var(--acc)" }}
          >
            <ShieldCheck className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </div>
          <div className="overflow-hidden">
            <h2 className="truncate text-[13px] font-semibold text-console-on-surface">
              Command Console
            </h2>
            <p className="truncate text-[12px] text-console-on-surface-variant">
              Active Ops
            </p>
          </div>
        </div>

        <div className="flex flex-1 flex-col overflow-y-auto px-2 py-3 md:items-center md:px-0 md:pt-3.5">
          {GROUPS.map((group, gi) => {
            const items = visible.filter((item) => item.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group} className="flex flex-col gap-1 md:items-center">
                {gi > 0 && (
                  <div className="my-2 h-px w-full bg-[var(--cmd-border)] md:w-7" aria-hidden="true" />
                )}
                <div className="px-3 pt-2 pb-1 font-console-label-caps text-[10px] font-semibold uppercase tracking-[0.12em] text-console-outline md:hidden">
                  {group}
                </div>
                {items.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(item.href + "/");
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={onClose}
                      title={item.label}
                      aria-label={item.label}
                      aria-current={active ? "page" : undefined}
                      className={`group relative flex h-11 items-center gap-3 rounded-[10px] px-3 transition-colors md:w-11 md:justify-center md:px-0 ${
                        active
                          ? ""
                          : "text-console-on-surface-variant hover:bg-console-surface-container hover:text-console-on-surface"
                      }`}
                      style={
                        active
                          ? {
                              background: "color-mix(in srgb, var(--acc) 18%, transparent)",
                              color: "var(--acc)",
                              boxShadow: "inset 3px 0 0 var(--acc)",
                            }
                          : undefined
                      }
                    >
                      <Icon className="h-[20px] w-[20px] shrink-0" strokeWidth={1.8} />
                      <span className="truncate text-[13px] font-medium md:hidden">
                        {item.label}
                      </span>
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute left-[calc(100%+10px)] z-50 hidden rounded-md border border-[var(--cmd-border-strong)] bg-[var(--cmd-surface)] px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-console-on-surface opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 md:block"
                      >
                        {item.label}
                      </span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </div>
      </nav>
    </>
  );
}
