import type {
  AccessRequest,
  AgencyOption,
  AgentHealth,
  AlertCounts,
  AlertDeliveryRow,
  AlertItem,
  AuditEntry,
  CitizenChatReply,
  CitizenReport,
  Conflict,
  CurrentUser,
  EvidenceEntry,
  IncidentForecast,
  IncidentState,
  IncidentSummary,
  MetricsSummary,
  Recommendation,
  RecommendationCounts,
  RecommendationStatus,
  RecipientEntry,
  ResourcesResponse,
  TrailEntry,
} from "./types";
import * as fx from "./mock-fixtures";

// Demo mode: NEXT_PUBLIC_MOCK_DATA is inlined at BUILD time. When it is
// exactly "true", every function below answers from lib/mock-fixtures.ts and
// makes no network call; any other value leaves the real API path untouched.
export const MOCK_MODE = process.env.NEXT_PUBLIC_MOCK_DATA === "true";

// Backend V2 base URL. NEXT_PUBLIC_* is inlined at BUILD time, so production
// builds must set NEXT_PUBLIC_API_BASE; the localhost default is dev-only.
export const API_BASE = (
  process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8001"
).replace(/\/+$/, "");

// Fired when the backend answers 401 so the auth layer can drop the session
// and send the user back to /login (token expired or revoked).
export const AUTH_EXPIRED_EVENT = "eoc:auth-expired";

// ---------------------------------------------------------------------------
// Wire types (what backend-v2 actually returns) and adapters to the UI types.
// Keeping the mapping in one place means components never see V2 field names.
// ---------------------------------------------------------------------------

interface WireRecommendation {
  id: string;
  incident_id?: string;
  incident?: string;
  incident_code?: string;
  source_summary?: string;
  agent_id: string;
  action?: string;
  title?: string;
  priority?: string;
  confidence: number;
  reasoning?: string;
  rationale?: string;
  target_agency_id?: string | null;
  status: string;
  created_at: string;
  severity?: number;
  severity_score?: number;
  evidence?: (string | EvidenceEntry)[];
  resources_used?: string | string[];
  alternatives?: string;
  recipients?: RecipientEntry[];
  decided_by?: string | null;
  decided_at?: string | null;
  reject_reason?: string | null;
  details?: Recommendation["details"];
  geo?: Recommendation["geo"];
}

interface WireIncident {
  id: string;
  status: string;
  severity: number;
  latitude: number | null;
  longitude: number | null;
  district: string | null;
  state_region: string | null;
  updated_at: string;
  event_count?: number;
}

interface WireAudit {
  id: string;
  timestamp: string;
  actor_type: string;
  actor_id: string;
  action: string;
  incident_id: string | null;
  recommendation_id: string | null;
  metadata: Record<string, unknown>;
}

interface WireBlackboardEntry {
  severity?: number;
  action?: string | null;
  evidence?: string[];
  rationale?: string;
  confidence?: number;
  details?: Recommendation["details"];
}

// The backend stores UTC. SQLite-backed (dev) deployments serialize naive
// timestamps with no zone designator, which browsers would parse as LOCAL
// time; normalise so a timestamp always means the same instant.
export function utc(ts: string): string {
  return /[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : `${ts}Z`;
}

const KNOWN_STATUSES: RecommendationStatus[] = ["pending", "approved", "rejected", "overridden", "expired"];

export function toRecommendation(w: WireRecommendation): Recommendation {
  const status = w.status.toLowerCase() as RecommendationStatus;
  const rawEvidence = w.evidence ?? [];
  const evidenceIds: string[] = [];
  const evidenceItems: EvidenceEntry[] = [];
  rawEvidence.forEach((ev, idx) => {
    if (typeof ev === "string") {
      evidenceIds.push(ev);
    } else if (ev && typeof ev === "object") {
      const id = ev.id ?? `ev-${idx + 1}`;
      evidenceIds.push(id);
      evidenceItems.push({
        id,
        label: ev.label,
        source: ev.source,
        observed_at: ev.observed_at,
        weight: ev.weight,
      });
    }
  });
  const incidentId = w.incident_id ?? w.incident ?? "";
  return {
    rec_id: w.id,
    incident_id: incidentId,
    incident_code: w.incident_code ?? w.incident ?? (incidentId.startsWith("INC-") ? incidentId : undefined),
    source_summary: w.source_summary,
    agent_id: w.agent_id,
    action: w.action ?? w.title ?? "",
    title: w.title ?? w.action ?? "",
    rationale: w.rationale ?? w.reasoning ?? "",
    confidence: w.confidence,
    severity: w.severity_score ?? w.severity ?? 0,
    status: KNOWN_STATUSES.includes(status) ? status : "pending",
    created_at: utc(w.created_at),
    evidence: evidenceIds,
    evidence_items: evidenceItems.length > 0 ? evidenceItems : undefined,
    resources_used: w.resources_used,
    alternatives: w.alternatives,
    recipients: w.recipients,
    decided_by: w.decided_by ?? null,
    decided_at: w.decided_at ? utc(w.decided_at) : null,
    reject_reason: w.reject_reason ?? null,
    geo: w.geo ?? null,
    details: w.details ?? {},
    target_agency: w.target_agency_id ?? null,
  };
}

export function toIncidentSummary(w: WireIncident): IncidentSummary {
  return {
    incident_id: w.id,
    lat: w.latitude,
    lon: w.longitude,
    last_ts: Date.parse(utc(w.updated_at)) / 1000,
    count: w.event_count ?? 0,
    state: w.state_region,
    district: w.district,
  };
}

export function toAuditEntry(w: WireAudit): AuditEntry {
  return {
    actor: `${w.actor_type.toLowerCase()}:${w.actor_id}`,
    action: w.action,
    target: w.recommendation_id ?? w.incident_id ?? "—",
    before: {},
    after: w.metadata ?? {},
    timestamp: utc(w.timestamp),
  };
}

function toIncidentState(
  incidentId: string,
  raw: Record<string, unknown> & { conflicts?: Conflict[] }
): IncidentState {
  const state: IncidentState = { conflicts: raw.conflicts ?? [] };
  for (const [agentId, value] of Object.entries(raw)) {
    if (agentId === "conflicts") continue;
    const e = value as WireBlackboardEntry;
    state[agentId] = {
      rec_id: `${incidentId}:${agentId}`,
      incident_id: incidentId,
      agent_id: agentId,
      action: e.action ?? "",
      rationale: e.rationale ?? "",
      confidence: e.confidence ?? 0,
      severity: e.severity ?? 0,
      status: "pending",
      created_at: "",
      evidence: e.evidence ?? [],
      details: e.details ?? {},
    };
  }
  return state;
}

// ---------------------------------------------------------------------------
// Demo-mode store (MOCK_MODE only). An in-memory copy of the fixtures so
// approve/reject/ingest visibly change the UI; nothing is persisted, a reload
// starts over. Demo tokens are "demo-<role>" and carry no secret — they only
// let the mock apply the same role/agency rules the backend enforces.
// ---------------------------------------------------------------------------

export type DemoRole = CurrentUser["role"];
export const DEMO_ROLES: DemoRole[] = ["admin", "operator", "viewer"];
const DEMO_AGENCY_ID = "city_emergency_mgmt";
// Situation-level agents are visible to everyone (GLOBAL_AGENTS in backend-v2).
const GLOBAL_AGENTS = new Set(["AG-1", "AG-2", "AG-8"]);

const clone = <T>(v: T): T => structuredClone(v);

const mockStore = {
  recs: clone(fx.MOCK_RECOMMENDATIONS),
  alerts: clone(fx.MOCK_ALERTS),
  incidents: clone(fx.MOCK_INCIDENTS),
  reports: clone(fx.mockCitizenReports()),
  audit: clone(fx.MOCK_AUDIT_ENTRIES),
  access: clone(fx.MOCK_ACCESS_REQUESTS),
  poll: clone(fx.MOCK_POLL_STATUS),
};

function demoRole(token: string | null): DemoRole {
  const r = token?.startsWith("demo-") ? token.slice(5) : "";
  return (DEMO_ROLES as string[]).includes(r) ? (r as DemoRole) : "viewer";
}

function demoActor(token: string | null): string {
  const role = demoRole(token);
  return `${role}:demo-${role}`;
}

function requireDemoRole(token: string | null, min: DemoRole, what: string) {
  const rank: Record<DemoRole, number> = { viewer: 0, operator: 1, admin: 2 };
  if (rank[demoRole(token)] < rank[min]) throw new ApiError(`${what} failed: 403`, 403);
}

// Mirrors backend RBAC: resource-targeted agents are scoped to the owning
// agency plus ADMIN; an unresolved agency stays ADMIN-only.
function visibleToDemo(token: string | null, rec: Recommendation): boolean {
  if (demoRole(token) === "admin" || GLOBAL_AGENTS.has(rec.agent_id)) return true;
  return rec.target_agency === DEMO_AGENCY_ID;
}

export function demoLogin(role: DemoRole): LoginResult {
  const label = role[0].toUpperCase() + role.slice(1);
  return {
    accessToken: `demo-${role}`,
    user: {
      username: `Demo ${label}`,
      role,
      agency: "City Emergency Management (demo)",
      exp: Math.floor(Date.now() / 1000) + 8 * 3600,
      mustChangePassword: false,
    },
  };
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export interface LoginResult {
  accessToken: string;
  user: CurrentUser;
}

function jwtExp(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp === "number" ? payload.exp : 0;
  } catch {
    return 0;
  }
}

export async function login(email: string, password: string): Promise<LoginResult> {
  if (MOCK_MODE) throw new Error("demo mode: use a demo role to sign in");
  const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error("invalid credentials");
  const body = await res.json();
  return {
    accessToken: body.access_token as string,
    user: {
      username: (body.email as string | undefined) ?? email,
      role: String(body.role).toLowerCase() as CurrentUser["role"],
      agency: (body.agency_name as string | undefined) ?? String(body.agency_id),
      exp: jwtExp(body.access_token),
      mustChangePassword: Boolean(body.must_change_password),
    },
  };
}

// Wraps fetch with the bearer token; a 401 tells the auth layer the session
// is dead so it can return the user to /login.
export async function authFetch(
  url: string,
  token: string | null,
  opts: RequestInit = {}
): Promise<Response> {
  const headers = {
    ...(opts.headers || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetch(url, { ...opts, headers });
  if (res.status === 401 && typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  }
  return res;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function fetchResources(token: string | null): Promise<ResourcesResponse> {
  if (MOCK_MODE) return clone(fx.MOCK_RESOURCES);
  const res = await authFetch(`${API_BASE}/api/v1/resources`, token);
  if (!res.ok) throw new Error(`resources fetch failed: ${res.status}`);
  const body = (await res.json()) as ResourcesResponse;
  // V2 names hospital capacity `beds_total`; the UI reads `capacity`.
  body.hospitals = (body.hospitals ?? []).map((h) => ({ ...h, capacity: h.capacity ?? h.beds_total }));
  return body;
}

export async function fetchRecommendations(
  token: string | null,
  status?: RecommendationStatus
): Promise<Recommendation[]> {
  if (MOCK_MODE) {
    const visible = mockStore.recs.filter((r) => visibleToDemo(token, r));
    return clone(status ? visible.filter((r) => r.status === status) : visible);
  }
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  const res = await authFetch(`${API_BASE}/api/v1/recommendations${qs}`, token);
  if (!res.ok) throw new Error(`recommendations fetch failed: ${res.status}`);
  return ((await res.json()) as WireRecommendation[]).map(toRecommendation);
}

export async function fetchRecommendationCounts(
  token: string | null
): Promise<RecommendationCounts> {
  if (MOCK_MODE) {
    const visible = mockStore.recs.filter((r) => visibleToDemo(token, r));
    return {
      pending: visible.filter((r) => r.status === "pending").length,
      approved: visible.filter((r) => r.status === "approved").length,
      rejected: visible.filter((r) => r.status === "rejected").length,
    };
  }
  const res = await authFetch(`${API_BASE}/api/v1/recommendations/counts`, token);
  if (!res.ok) throw new Error(`recommendation counts fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchRecommendationTrail(
  token: string | null,
  recId: string
): Promise<TrailEntry[]> {
  if (MOCK_MODE) {
    const rec = mockStore.recs.find((r) => r.rec_id === recId && visibleToDemo(token, r));
    if (!rec) return [];
    return clone(fx.mockTrailForRec(rec));
  }
  const res = await authFetch(`${API_BASE}/api/v1/recommendations/${recId}/trail`, token);
  if (!res.ok) throw new Error(`recommendation trail fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchIncidents(token: string | null): Promise<IncidentSummary[]> {
  if (MOCK_MODE) return clone(mockStore.incidents);
  const res = await authFetch(`${API_BASE}/api/v1/incidents`, token);
  if (!res.ok) throw new Error(`incidents fetch failed: ${res.status}`);
  return ((await res.json()) as WireIncident[]).map(toIncidentSummary);
}

export async function fetchIncidentState(
  token: string | null,
  incidentId: string
): Promise<IncidentState> {
  if (MOCK_MODE) return clone(fx.mockIncidentState(incidentId, mockStore.recs));
  const res = await authFetch(`${API_BASE}/api/v1/incidents/${incidentId}/state`, token);
  if (!res.ok) throw new Error(`incident state fetch failed: ${res.status}`);
  return toIncidentState(incidentId, await res.json());
}

export async function fetchForecast(token: string | null, incidentId: string): Promise<IncidentForecast> {
  if (MOCK_MODE) return clone(fx.mockForecast(incidentId));
  const res = await authFetch(`${API_BASE}/api/v1/incidents/${incidentId}/forecast`, token);
  if (!res.ok) throw new Error(`forecast fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchAudit(token: string | null): Promise<AuditEntry[]> {
  if (MOCK_MODE) {
    requireDemoRole(token, "admin", "audit fetch");
    return clone(mockStore.audit).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }
  const res = await authFetch(`${API_BASE}/api/v1/audit`, token);
  if (!res.ok) throw new Error(`audit fetch failed: ${res.status}`);
  const rows = ((await res.json()) as WireAudit[]).map(toAuditEntry);
  // The API returns newest-first; AuditPage expects oldest-first and reverses.
  return rows.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export async function fetchMetrics(token: string | null): Promise<MetricsSummary> {
  if (MOCK_MODE) return clone(fx.MOCK_METRICS);
  const res = await authFetch(`${API_BASE}/api/v1/metrics`, token);
  if (!res.ok) throw new Error(`metrics fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchAgentHealth(token: string | null): Promise<AgentHealth[]> {
  if (MOCK_MODE) return clone(fx.MOCK_AGENT_HEALTH);
  const res = await authFetch(`${API_BASE}/api/v1/agents/health`, token);
  if (!res.ok) throw new Error(`agent health fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchCitizenReports(
  token: string | null,
  incidentId?: string
): Promise<CitizenReport[]> {
  if (MOCK_MODE) {
    return clone(incidentId ? mockStore.reports.filter((r) => r.incident_id === incidentId) : mockStore.reports);
  }
  const url = incidentId
    ? `${API_BASE}/api/v1/citizen/reports?incident_id=${encodeURIComponent(incidentId)}`
    : `${API_BASE}/api/v1/citizen/reports`;
  const res = await authFetch(url, token);
  if (!res.ok) throw new Error(`citizen reports fetch failed: ${res.status}`);
  return ((await res.json()) as CitizenReport[]).map((r) => ({ ...r, timestamp: utc(r.timestamp) }));
}

export async function fetchSeverityGeojson(token: string | null, incidentId: string) {
  if (MOCK_MODE) return clone(fx.mockSeverityGeojson(incidentId));
  const res = await authFetch(`${API_BASE}/api/v1/incidents/${incidentId}/severity`, token);
  if (!res.ok) throw new Error(`severity fetch failed: ${res.status}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

function syncLinkedAlertRecStatus(rec: Recommendation) {
  mockStore.alerts.forEach((a) => {
    if (a.recommendation_id === rec.rec_id) {
      a.recommendation_status =
        rec.status === "approved"
          ? "Approved"
          : rec.status === "rejected"
            ? "Rejected"
            : "Awaiting approval";
    }
  });
}

export async function approveRecommendation(
  token: string | null,
  recId: string
): Promise<Recommendation> {
  if (MOCK_MODE) {
    requireDemoRole(token, "operator", "approve");
    const rec = mockStore.recs.find((r) => r.rec_id === recId && visibleToDemo(token, r));
    if (!rec) throw new Error("approve failed: 404");
    if (rec.status !== "pending") throw new Error("approve failed: 409");
    rec.status = "approved";
    rec.decided_by = `Demo ${demoRole(token)[0].toUpperCase()}${demoRole(token).slice(1)}`;
    rec.decided_at = new Date().toISOString();
    rec.reject_reason = null;
    syncLinkedAlertRecStatus(rec);
    mockStore.audit.push({
      actor: demoActor(token),
      action: "approve",
      target: recId,
      before: { status: "pending" },
      after: { status: "approved" },
      timestamp: rec.decided_at,
    });
    return clone(rec);
  }
  const res = await authFetch(`${API_BASE}/api/v1/recommendations/${recId}/approve`, token, {
    method: "POST",
  });
  if (!res.ok) throw new ApiError(`approve failed: ${res.status}`, res.status);
  return toRecommendation(await res.json());
}

export async function rejectRecommendation(
  token: string | null,
  recId: string,
  reason: string
): Promise<Recommendation> {
  if (MOCK_MODE) {
    requireDemoRole(token, "operator", "reject");
    if (reason.trim().length < 3) throw new ApiError("Reason required (3+ characters)", 422);
    const rec = mockStore.recs.find((r) => r.rec_id === recId && visibleToDemo(token, r));
    if (!rec) throw new Error("reject failed: 404");
    if (rec.status !== "pending") throw new Error("reject failed: 409");
    rec.status = "rejected";
    rec.decided_by = `Demo ${demoRole(token)[0].toUpperCase()}${demoRole(token).slice(1)}`;
    rec.decided_at = new Date().toISOString();
    rec.reject_reason = reason.trim();
    syncLinkedAlertRecStatus(rec);
    mockStore.audit.push({
      actor: demoActor(token),
      action: "reject",
      target: recId,
      before: { status: "pending" },
      after: { status: "rejected", reason: rec.reject_reason },
      timestamp: rec.decided_at,
    });
    return clone(rec);
  }
  const res = await authFetch(`${API_BASE}/api/v1/recommendations/${recId}/reject`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason }),
  });
  if (!res.ok) throw new ApiError(`reject failed: ${res.status}`, res.status);
  return toRecommendation(await res.json());
}

export async function undoRecommendation(
  token: string | null,
  recId: string
): Promise<Recommendation> {
  if (MOCK_MODE) {
    requireDemoRole(token, "operator", "undo");
    const rec = mockStore.recs.find((r) => r.rec_id === recId && visibleToDemo(token, r));
    if (!rec) throw new Error("undo failed: 404");
    const prevStatus = rec.status;
    rec.status = "pending";
    rec.decided_by = null;
    rec.decided_at = null;
    rec.reject_reason = null;
    syncLinkedAlertRecStatus(rec);
    mockStore.audit.push({
      actor: demoActor(token),
      action: "undo",
      target: recId,
      before: { status: prevStatus },
      after: { status: "pending" },
      timestamp: new Date().toISOString(),
    });
    return clone(rec);
  }
  const res = await authFetch(`${API_BASE}/api/v1/recommendations/${recId}/undo`, token, {
    method: "POST",
  });
  if (!res.ok) throw new ApiError(`undo failed: ${res.status}`, res.status);
  return toRecommendation(await res.json());
}

export async function decideRecommendation(
  token: string | null,
  recId: string,
  action: "approve" | "reject",
  reason = "Rejected in command triage"
): Promise<Recommendation> {
  return action === "approve"
    ? approveRecommendation(token, recId)
    : rejectRecommendation(token, recId, reason);
}

// ---------------------------------------------------------------------------
// Alerts center feed & delivery logs
// ---------------------------------------------------------------------------

export type AlertWindow = "24h" | "7d" | "30d";

export interface AlertQueryFilters {
  severity?: "critical" | "high" | "";
  unacknowledged?: boolean;
  delivery_failed?: boolean;
  since?: AlertWindow;
}

function windowMs(since: AlertWindow = "24h"): number {
  if (since === "7d") return 7 * 24 * 3600_000;
  if (since === "30d") return 30 * 24 * 3600_000;
  return 24 * 3600_000;
}

function inWindow(createdAt: string, since: AlertWindow = "24h"): boolean {
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts)) return true;
  return Date.now() - ts <= windowMs(since);
}

function alertHasFailure(a: AlertItem): boolean {
  return a.channel_summaries.some((c) => c.status === "failed");
}

export async function fetchAlerts(
  token: string | null,
  filters: AlertQueryFilters = {}
): Promise<AlertItem[]> {
  if (MOCK_MODE) {
    const since = filters.since ?? "24h";
    return clone(
      mockStore.alerts
        .filter((a) => inWindow(a.created_at, since))
        .filter((a) => !filters.severity || a.severity === filters.severity)
        .filter((a) => !filters.unacknowledged || !a.acknowledged_by)
        .filter((a) => !filters.delivery_failed || alertHasFailure(a))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
    );
  }
  const params = new URLSearchParams();
  params.set("severity", filters.severity ?? "");
  params.set("unacknowledged", filters.unacknowledged ? "true" : "");
  params.set("delivery_failed", filters.delivery_failed ? "true" : "");
  params.set("since", filters.since ?? "24h");
  const res = await authFetch(`${API_BASE}/api/v1/alerts?${params.toString()}`, token);
  if (!res.ok) throw new ApiError(`alerts fetch failed: ${res.status}`, res.status);
  const rows = (await res.json()) as AlertItem[];
  return rows.map((a) => ({ ...a, created_at: utc(a.created_at) }));
}

export async function fetchAlertCounts(
  token: string | null,
  since: AlertWindow = "24h"
): Promise<AlertCounts> {
  if (MOCK_MODE) {
    const scoped = mockStore.alerts.filter((a) => inWindow(a.created_at, since));
    return {
      all: scoped.length,
      critical: scoped.filter((a) => a.severity === "critical").length,
      high: scoped.filter((a) => a.severity === "high").length,
      unacknowledged: scoped.filter((a) => !a.acknowledged_by).length,
      delivery_failed: scoped.filter((a) => alertHasFailure(a)).length,
    };
  }
  const res = await authFetch(
    `${API_BASE}/api/v1/alerts/counts?since=${encodeURIComponent(since)}`,
    token
  );
  if (!res.ok) throw new ApiError(`alert counts fetch failed: ${res.status}`, res.status);
  return res.json();
}

export async function fetchAlertDeliveries(
  token: string | null,
  alertId: string
): Promise<AlertDeliveryRow[]> {
  if (MOCK_MODE) {
    const found = mockStore.alerts.find((a) => a.id === alertId);
    return clone(found?.deliveries ?? []);
  }
  const res = await authFetch(`${API_BASE}/api/v1/alerts/${alertId}/deliveries`, token);
  if (!res.ok) throw new ApiError(`deliveries fetch failed: ${res.status}`, res.status);
  return res.json();
}

export async function acknowledgeAlert(
  token: string | null,
  alertId: string
): Promise<AlertItem> {
  if (MOCK_MODE) {
    const alert = mockStore.alerts.find((a) => a.id === alertId);
    if (!alert) throw new ApiError("acknowledge failed: 404", 404);
    if (demoRole(token) === "viewer" && alert.target_agency !== DEMO_AGENCY_ID) {
      throw new ApiError("Only the target agency can acknowledge this alert", 403);
    }
    const roleLabel = demoRole(token);
    alert.acknowledged_by =
      roleLabel === "viewer"
        ? "Viewer · City Emergency"
        : roleLabel === "operator"
          ? "Demo Operator"
          : "Demo Admin";
    alert.acknowledged_at = new Date().toISOString();
    mockStore.audit.push({
      actor: demoActor(token),
      action: "acknowledge_alert",
      target: alertId,
      before: { acknowledged_by: null },
      after: { acknowledged_by: alert.acknowledged_by },
      timestamp: alert.acknowledged_at,
    });
    return clone(alert);
  }
  const res = await authFetch(`${API_BASE}/api/v1/alerts/${alertId}/acknowledge`, token, {
    method: "POST",
  });
  if (!res.ok) throw new ApiError(`acknowledge failed: ${res.status}`, res.status);
  return res.json();
}

export async function retryAlert(
  token: string | null,
  alertId: string
): Promise<{ alert: AlertItem; deliveries: AlertDeliveryRow[] }> {
  if (MOCK_MODE) {
    requireDemoRole(token, "operator", "retry");
    const alert = mockStore.alerts.find((a) => a.id === alertId);
    if (!alert) throw new ApiError("retry failed: 404", 404);
    alert.deliveries = (alert.deliveries ?? []).map((row) =>
      row.status === "delivered"
        ? row
        : {
            ...row,
            status: "delivered",
            status_label: "Delivered",
            status_code: 200,
          }
    );
    alert.channel_summaries = alert.channel_summaries.map((ch) => {
      if (ch.status === "ok") return ch;
      if (ch.channel === "webhook") return { ...ch, label: "Webhook ✓", status: "ok" };
      if (ch.channel === "email") {
        const emailCount = alert.deliveries?.filter((d) => d.channel === "Email").length || 3;
        return { ...ch, label: `Email ${emailCount}/${emailCount}`, status: "ok" };
      }
      return { ...ch, label: `${ch.channel} ✓`, status: "ok" };
    });
    return clone({ alert, deliveries: alert.deliveries });
  }
  const res = await authFetch(`${API_BASE}/api/v1/alerts/${alertId}/retry`, token, {
    method: "POST",
  });
  if (!res.ok) throw new ApiError(`retry failed: ${res.status}`, res.status);
  const body = await res.json();
  if (body && Array.isArray(body.deliveries) && body.alert) {
    return body;
  }
  const [alertList, deliveries] = await Promise.all([
    fetchAlerts(token),
    fetchAlertDeliveries(token, alertId),
  ]);
  const updated = alertList.find((a) => a.id === alertId);
  if (!updated) throw new ApiError("alert missing after retry", 404);
  return { alert: updated, deliveries };
}

// ---------------------------------------------------------------------------
// Same-origin server proxies (app/api/*). Device credentials for citizen
// chat/reports and the demo sensor live in SERVER env only — they are never
// shipped to the browser.
// ---------------------------------------------------------------------------

export async function postCitizenChat(message: string, language = "en"): Promise<CitizenChatReply> {
  if (MOCK_MODE) return { ...clone(fx.MOCK_CITIZEN_CHAT_REPLY), language };
  const res = await fetch("/api/citizen-chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, language }),
  });
  if (!res.ok) throw new Error(`citizen chat failed: ${res.status}`);
  const body = await res.json();
  return {
    reply: body.reply,
    language: body.language,
    llm_used: body.reasoning_mode === "llm",
    sources: body.sources ?? [],
    language_fallback: Boolean(body.language_fallback),
  };
}

export async function postCitizenReport(report: {
  message: string;
  claimed_severity: number;
  lat?: number;
  lon?: number;
  reporter_contact?: string;
}): Promise<{ incident_id: string }> {
  if (MOCK_MODE) {
    const incident_id = fx.INC_1;
    mockStore.reports.push({
      event_id: `evt-citizen-demo-${mockStore.reports.length + 1}`,
      incident_id,
      reporter_id: "anon-demo",
      message: report.message,
      claimed_severity: report.claimed_severity,
      confidence: 0.5,
      flagged_for_review: false,
      timestamp: new Date().toISOString(),
    });
    return { incident_id };
  }
  const res = await fetch("/api/citizen-report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
  });
  if (!res.ok) throw new Error(`citizen report failed: ${res.status}`);
  return res.json();
}

// Backend V2 ingestion is async (202): recommendations arrive later over the
// authenticated /ws/alerts socket. The demo sensor is proxied server-side,
// operator+ only, and disabled unless DEMO_INGEST_ENABLED=true.
export async function ingestWaterLevel(token: string | null, reading: number) {
  if (MOCK_MODE) {
    requireDemoRole(token, "operator", "ingest");
    const inc = mockStore.incidents.find((i) => i.incident_id === fx.INC_1);
    if (inc) {
      inc.count += 1;
      inc.last_ts = Date.now() / 1000;
    }
    return { event_id: `evt-demo-wl-${reading}-${Date.now()}`, incident_id: fx.INC_1, status: "accepted" };
  }
  const res = await fetch("/api/demo-ingest", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ reading }),
  });
  if (!res.ok) throw new Error(`ingest failed: ${res.status}`);
  return res.json() as Promise<{ event_id: string; incident_id: string; status: string }>;
}


// ---------------------------------------------------------------------------
// Accounts (SEC-1): public request forms go through same-origin proxies; admin
// review and password change go straight to the API with the bearer token.
// ---------------------------------------------------------------------------

async function postPublic(path: string, body: unknown): Promise<void> {
  if (MOCK_MODE) return;
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(String(res.status));
}

export const postAccessRequest = (body: {
  email: string;
  full_name: string;
  agency_text?: string;
  requested_role?: "OPERATOR" | "VIEWER";
}) => postPublic("/api/access-request", body);

export const postResetRequest = (email: string) => postPublic("/api/reset-request", { email });

export async function changePassword(token: string | null, current: string, next: string): Promise<void> {
  if (MOCK_MODE) return;
  const res = await authFetch(`${API_BASE}/api/v1/auth/change-password`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ current_password: current, new_password: next }),
  });
  if (res.status === 204) return;
  if (res.status === 422) throw new Error("New password must be at least 10 characters and different from the current one.");
  if (res.status === 401) throw new Error("Current password is incorrect.");
  throw new Error("Could not change password.");
}

export async function fetchAccessRequests(token: string | null): Promise<AccessRequest[]> {
  if (MOCK_MODE) {
    requireDemoRole(token, "admin", "access requests fetch");
    return clone(mockStore.access);
  }
  const res = await authFetch(`${API_BASE}/api/v1/access/requests`, token);
  if (!res.ok) throw new Error(`access requests fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchAgencies(token: string | null): Promise<AgencyOption[]> {
  if (MOCK_MODE) {
    requireDemoRole(token, "admin", "agencies fetch");
    return clone(fx.MOCK_AGENCIES);
  }
  const res = await authFetch(`${API_BASE}/api/v1/access/agencies`, token);
  if (!res.ok) throw new Error(`agencies fetch failed: ${res.status}`);
  return res.json();
}

export async function approveAccessRequest(
  token: string | null,
  id: string,
  opts: { agency_id?: string; role?: string }
): Promise<{ email: string; temporary_password: string }> {
  if (MOCK_MODE) {
    requireDemoRole(token, "admin", "approve");
    const req = mockStore.access.find((r) => r.id === id && r.status === "PENDING");
    if (!req) throw new Error("approve failed: 409");
    req.status = "APPROVED";
    req.decided_at = new Date().toISOString();
    // Demo mode never issues a credential.
    return { email: req.email, temporary_password: "(demo mode: no password issued)" };
  }
  const res = await authFetch(`${API_BASE}/api/v1/access/requests/${id}/approve`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new Error(detail?.error?.message ?? detail?.message ?? `approve failed: ${res.status}`);
  }
  return res.json();
}

export async function rejectAccessRequest(token: string | null, id: string): Promise<void> {
  if (MOCK_MODE) {
    requireDemoRole(token, "admin", "reject");
    const req = mockStore.access.find((r) => r.id === id && r.status === "PENDING");
    if (!req) throw new Error("reject failed: 409");
    req.status = "REJECTED";
    req.decided_at = new Date().toISOString();
    return;
  }
  const res = await authFetch(`${API_BASE}/api/v1/access/requests/${id}/reject`, token, { method: "POST" });
  if (!res.ok) throw new Error(`reject failed: ${res.status}`);
}

// ---------------------------------------------------------------------------
// Data pollers (admin-only): background pulls from public feeds. Status is
// in-memory per backend process, so it resets when the backend restarts.
// ---------------------------------------------------------------------------

export const POLL_SOURCES = ["open_meteo", "usgs", "gdacs"] as const;
export type PollSource = (typeof POLL_SOURCES)[number];

export interface PollSourceStatus {
  last_run: string | null;
  last_count: number;
  last_error: string | null;
}

// Sources that have never run are absent from the backend's response.
export type PollStatusMap = Partial<Record<PollSource, PollSourceStatus>>;

export interface PollResult {
  fetched: number;
  ingested: number;
  skipped_duplicate: number;
  error: string | null;
}

// Thrown with the HTTP status so callers can tell "not an admin" (403) apart
// from "backend unreachable" (status 0).
export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function pollRequest(url: string, token: string | null, opts: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await authFetch(url, token, opts);
  } catch {
    throw new ApiError("Backend unreachable", 0);
  }
  if (!res.ok) throw new ApiError(`poll request failed: ${res.status}`, res.status);
  return res;
}

export async function fetchPollStatus(token: string | null): Promise<PollStatusMap> {
  if (MOCK_MODE) {
    requireDemoRole(token, "admin", "poll request");
    return clone(mockStore.poll);
  }
  const res = await pollRequest(`${API_BASE}/api/v1/ingestion/poll/status`, token);
  const body = (await res.json()) as PollStatusMap;
  for (const entry of Object.values(body)) {
    if (entry?.last_run) entry.last_run = utc(entry.last_run);
  }
  return body;
}

export async function triggerPoll(token: string | null, source: PollSource): Promise<PollResult> {
  if (MOCK_MODE) {
    requireDemoRole(token, "admin", "poll request");
    // Re-polling a static demo feed only finds items already ingested.
    const fetched = mockStore.poll[source]?.last_count ?? 0;
    mockStore.poll[source] = { last_run: new Date().toISOString(), last_count: fetched, last_error: null };
    return { fetched, ingested: 0, skipped_duplicate: fetched, error: null };
  }
  const res = await pollRequest(`${API_BASE}/api/v1/ingestion/poll/${source}`, token, { method: "POST" });
  return res.json();
}
