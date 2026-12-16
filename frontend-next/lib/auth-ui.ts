import type { CurrentUser } from "./types";

export type RoleId = CurrentUser["role"];

export interface RoleMeta {
  id: RoleId;
  keyHint: "1" | "2" | "3";
  label: string;
  chipLabel: string;
  accent: string;
  shortDesc: string;
  fullDesc: string;
  landingPath: string;
  landingLabel: string;
  article: "a" | "an";
}

export const ROLES: readonly RoleMeta[] = [
  {
    id: "admin",
    keyHint: "1",
    label: "Admin",
    chipLabel: "ADMIN",
    accent: "#8f9bff",
    shortDesc: "People and settings",
    fullDesc:
      "Run the platform. Add people and agencies, set who gets notified, and read the full audit log.",
    landingPath: "/command",
    landingLabel: "Command",
    article: "an",
  },
  {
    id: "operator",
    keyHint: "2",
    label: "Operator",
    chipLabel: "OPERATOR",
    accent: "#6fb6ff",
    shortDesc: "Approve the response",
    fullDesc:
      "Run the response. Review what the agents recommend, approve or reject, and watch every incident.",
    landingPath: "/recommendations",
    landingLabel: "Recommendations",
    article: "an",
  },
  {
    id: "viewer",
    keyHint: "3",
    label: "Viewer",
    chipLabel: "VIEWER",
    accent: "#4fd1b5",
    shortDesc: "Hospitals, universities",
    fullDesc:
      "Stay informed. See the alerts sent to your hospital or university, acknowledge them, keep your resources current.",
    landingPath: "/alerts",
    landingLabel: "Alerts",
    article: "a",
  },
] as const;

export const ROLE_BY_ID: Record<RoleId, RoleMeta> = {
  admin: ROLES[0],
  operator: ROLES[1],
  viewer: ROLES[2],
};

export function roleHomeRoute(role: RoleId): string {
  return ROLE_BY_ID[role].landingPath;
}

const PATH_LABELS: Array<[prefix: string, label: string]> = [
  ["/command", "Command"],
  ["/map", "Map"],
  ["/alerts", "Alerts"],
  ["/incidents", "Incidents"],
  ["/recommendations", "Recommendations"],
  ["/resources", "Resources"],
  ["/routes", "Routes"],
  ["/medical", "Medical"],
  ["/citizens", "Citizens"],
  ["/data-sources", "Data Sources"],
  ["/agents", "Agents"],
  ["/audit", "Audit"],
  ["/access", "Access"],
  ["/settings", "Settings"],
];

// Only a path on this site may follow sign-in (OWASP unvalidated redirects).
// Browsers drop tabs and newlines and treat "\" as "/", so "/\t/evil.com"
// or "/\\evil.com" would leave the site: reject control characters and
// backslashes anywhere, then confirm the URL stays on our origin.
export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const base = "https://app.invalid";
    const url = new URL(trimmed, base);
    if (url.origin !== base) return null;
  } catch {
    return null;
  }
  if (trimmed === "/login" || trimmed.startsWith("/login?")) return null;
  return trimmed;
}

export function resolveNextLabel(path: string | null | undefined): string | null {
  const safe = safeNextPath(path);
  if (!safe) return null;
  const pathname = safe.split("?")[0];
  const hit = PATH_LABELS.find(
    ([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  return hit ? hit[1] : null;
}

export function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export interface PasswordValidation {
  minLength: boolean;
  differsFromCurrent: boolean;
  matchesConfirm: boolean;
  allPassed: boolean;
  strengthSegments: 0 | 1 | 2 | 3 | 4;
}

export function evaluatePassword(
  nextPassword: string,
  confirmPassword: string,
  currentPassword: string
): PasswordValidation {
  const minLength = nextPassword.length >= 10;
  const differsFromCurrent =
    nextPassword.length > 0 && nextPassword !== currentPassword;
  const matchesConfirm =
    confirmPassword.length > 0 && nextPassword === confirmPassword;

  let strengthSegments: 0 | 1 | 2 | 3 | 4 = 0;
  if (nextPassword.length > 0) {
    let score = 1;
    const classes = [
      /[a-z]/.test(nextPassword),
      /[A-Z]/.test(nextPassword),
      /[0-9]/.test(nextPassword),
      /[^A-Za-z0-9]/.test(nextPassword),
    ].filter(Boolean).length;

    if (minLength) score += 1;
    if (minLength && (classes >= 2 || nextPassword.length >= 12)) score += 1;
    if (nextPassword.length >= 12 && classes >= 3 && differsFromCurrent) score += 1;
    strengthSegments = Math.min(4, score) as 1 | 2 | 3 | 4;
  }

  return {
    minLength,
    differsFromCurrent,
    matchesConfirm,
    allPassed: minLength && differsFromCurrent && matchesConfirm,
    strengthSegments,
  };
}
