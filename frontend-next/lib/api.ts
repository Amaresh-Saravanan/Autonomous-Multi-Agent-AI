import type {
  AccessRequest,
  ActivityItem,
  AgencyOption,
  AgentHealth,
  AlertCounts,
  AlertDeliveryRow,
  AlertItem,
  AuditEntry,
  CitizenChatReply,
  CitizenReport,
  CommandSummary,
  Conflict,
  CurrentUser,
  EvidenceEntry,
  EvidenceItem,
  IncidentForecast,
  IncidentState,
  IncidentSummary,
  MetricsSummary,
  RecipientEntry,
  RecipientItem,
  Recommendation,
  RecommendationCounts,
  RecommendationStatus,
  ResourceCategory,
  ResourceItem,
  ResourcesResponse,
  SentAlert,
  TrailEntry,
  TimelineEvent,
  ReviewStatus,
} from "./types";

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
  kind?: string;
  title?: string;
  summary?: string;
  priority?: string;
  confidence: number;
  reasoning?: string;
  rationale?: string;
  target_agency_id?: string | null;
  status: string;
  created_at: string;
  severity?: number;
  severity_score?: number;
  evidence?: Array<string | EvidenceEntry>;
  resources_used?: string | string[];
  alternatives?: string;
  recipients?: Array<RecipientEntry | { id?: string; name?: string; channel?: string }>;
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

const AGENT_KIND_FALLBACK: Record<string, string> = {
  "AG-1": "EVENT CLASSIFICATION",
  "AG-2": "SHELTER PLANNING",
  "AG-3": "ALERT HOSPITALS",
  "AG-4": "MEDICAL COORDINATION",
  "AG-5": "ALLOCATE RESOURCES",
  "AG-6": "ROUTE OPTIMISATION",
  "AG-8": "SITUATION SUMMARY",
};

function humanizeAction(action: string | undefined): string {
  if (!action) return "Recommendation";
  const clean = action.replace(/_/g, " ").trim();
  return clean ? clean[0].toUpperCase() + clean.slice(1) : "Recommendation";
}

function normalizeEvidence(
  raw: Array<string | EvidenceEntry> | undefined
): EvidenceItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, idx) => {
      if (typeof item === "string") return { id: item, label: item };
      const id = String(item.id ?? item.label ?? `ev-${idx}`);
      const label = String(item.label ?? item.id ?? `Evidence ${idx + 1}`);
      return {
        id,
        label,
        source: item.source,
        observed_at: item.observed_at,
        weight: item.weight,
      };
    })
    .filter((item) => item.label.length > 0);
}

function normalizeRecipients(
  raw: Array<{ id?: string; name?: string; channel?: string }> | undefined,
  fallbackAgencyId: string | null | undefined
): RecipientItem[] {
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.map((r, idx) => ({
      id: String(r.id ?? `recp-${idx}`),
      name: String(r.name ?? r.id ?? "Target agency"),
      channel: r.channel,
    }));
  }
  if (fallbackAgencyId) {
    return [{ id: fallbackAgencyId, name: fallbackAgencyId.replace(/_/g, " ") }];
  }
  return [];
}

export function toRecommendation(w: WireRecommendation): Recommendation {
  const status = String(w.status ?? "pending").toLowerCase() as RecommendationStatus;
  const evidenceItems = normalizeEvidence(w.evidence);
  const recipients = normalizeRecipients(w.recipients, w.target_agency_id);
  const text = w.rationale ?? w.summary ?? w.reasoning ?? "";
  const incidentId = w.incident_id ?? w.incident ?? "";
  return {
    rec_id: w.id,
    incident_id: incidentId,
    incident_code:
      w.incident_code ?? w.incident ?? (incidentId.startsWith("INC-") ? incidentId : undefined),
    source_summary: w.source_summary,
    agent_id: w.agent_id,
    action: w.action ?? w.title ?? "",
    kind:
      w.kind ??
      AGENT_KIND_FALLBACK[w.agent_id] ??
      (w.action ? w.action.replace(/_/g, " ").toUpperCase() : "RECOMMENDATION"),
    title: w.title ?? humanizeAction(w.action),
    summary: w.summary ?? text,
    rationale: w.rationale ?? w.reasoning ?? text,
    confidence: w.confidence ?? 0,
    severity: w.severity_score ?? w.severity ?? 0,
    status: KNOWN_STATUSES.includes(status) ? status : "pending",
    created_at: utc(w.created_at),
    evidence: evidenceItems.map((e) => e.label),
    evidenceItems,
    evidence_items: evidenceItems.length > 0 ? evidenceItems : undefined,
    resources_used: w.resources_used,
    alternatives: w.alternatives,
    recipients,
    decided_by: w.decided_by ?? null,
    decided_at: w.decided_at ? utc(w.decided_at) : null,
    reject_reason: w.reject_reason ?? null,
    geo: w.geo ?? null,
    details: w.details ?? {},
    target_agency: w.target_agency_id ?? recipients[0]?.id ?? null,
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
    severity: w.severity,
    status: w.status,
  };
}

export function toAuditEntry(w: WireAudit): AuditEntry {
  // Changes are logged as metadata {from, to}; show those as before/after.
  const meta = (w.metadata ?? {}) as Record<string, unknown>;
  const asObject = (v: unknown): Record<string, unknown> =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : { value: v };
  return {
    actor: `${w.actor_type.toLowerCase()}:${w.actor_id}`,
    action: w.action,
    target: w.recommendation_id ?? w.incident_id ?? "—",
    // AuditPage highlights after.from/after.to; Before shows the old value.
    before: "from" in meta ? asObject(meta.from) : {},
    after: meta,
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
// Auth
// ---------------------------------------------------------------------------

export interface LoginResult {
  accessToken: string;
  user: CurrentUser;
}

export type LoginErrorCode =
  | "invalid_credentials"
  | "locked"
  | "rate_limited"
  | "network_error"
  | "unknown";

export class LoginApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: LoginErrorCode,
    public attemptsLeft?: number,
    public retryAfterSeconds?: number
  ) {
    super(message);
  }
}

function jwtExp(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp === "number" ? payload.exp : 0;
  } catch {
    return 0;
  }
}

function unwrapErrorPayload(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  if (obj.error && typeof obj.error === "object") return obj.error as Record<string, unknown>;
  if (obj.detail && typeof obj.detail === "object") return obj.detail as Record<string, unknown>;
  return obj;
}

function parseAgencyName(body: Record<string, unknown>): string {
  const agency = body.agency;
  if (typeof agency === "string" && agency.trim()) return agency;
  if (agency && typeof agency === "object") {
    const obj = agency as Record<string, unknown>;
    if (typeof obj.name === "string" && obj.name.trim()) return obj.name;
    if (typeof obj.id === "string" && obj.id.trim()) return obj.id;
  }
  if (typeof body.agency_name === "string" && body.agency_name.trim()) return body.agency_name;
  if (body.agency_id != null) return String(body.agency_id);
  return "Agency";
}

function normalizeRole(raw: unknown): CurrentUser["role"] {
  const lower = String(raw ?? "").toLowerCase();
  if (lower === "admin" || lower === "operator" || lower === "viewer") return lower;
  return "viewer";
}

export async function login(
  email: string,
  password: string,
  roleHint?: CurrentUser["role"]
): Promise<LoginResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        ...(roleHint ? { role_hint: roleHint.toUpperCase() } : {}),
      }),
    });
  } catch {
    throw new LoginApiError(
      "Cannot reach the sign-in server. Check your connection and try again.",
      0,
      "network_error"
    );
  }

  if (!res.ok) {
    const raw = await res.json().catch(() => null);
    const err = unwrapErrorPayload(raw);
    const serverMsg = typeof err.message === "string" ? err.message : undefined;
    if (res.status === 423 || err.code === "locked") {
      const retryAfter =
        typeof err.retry_after_seconds === "number"
          ? err.retry_after_seconds
          : Number(res.headers.get("Retry-After") ?? 900);
      throw new LoginApiError(
        serverMsg ?? "Too many failed attempts. Your account is temporarily locked.",
        res.status,
        "locked",
        undefined,
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 900
      );
    }
    if (res.status === 401 || err.code === "invalid_credentials") {
      const attemptsLeft =
        typeof err.attempts_left === "number" ? err.attempts_left : undefined;
      throw new LoginApiError(
        serverMsg ?? "Invalid credentials. Check your email and password and try again.",
        res.status,
        "invalid_credentials",
        attemptsLeft
      );
    }
    if (res.status === 429) {
      throw new LoginApiError(
        serverMsg ?? "Too many sign-in requests. Please wait a moment and try again.",
        429,
        "rate_limited"
      );
    }
    throw new LoginApiError(
      serverMsg ?? `Sign-in failed (${res.status}). Please try again.`,
      res.status,
      "unknown"
    );
  }

  const body = (await res.json()) as Record<string, unknown>;
  const userObj =
    body.user && typeof body.user === "object"
      ? (body.user as Record<string, unknown>)
      : undefined;
  const accessToken = String(body.access_token ?? "");
  const exp = jwtExp(accessToken) || Math.floor(Date.now() / 1000) + 8 * 3600;

  return {
    accessToken,
    user: {
      username:
        (typeof userObj?.email === "string" ? userObj.email : undefined) ??
        (typeof body.email === "string" ? body.email : undefined) ??
        email,
      name:
        (typeof userObj?.name === "string" ? userObj.name : undefined) ??
        (typeof body.name === "string" ? body.name : undefined),
      role: normalizeRole(body.role),
      agency: parseAgencyName(body),
      exp,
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
  const res = await authFetch(`${API_BASE}/api/v1/resources`, token);
  if (!res.ok) throw new Error(`resources fetch failed: ${res.status}`);
  const body = (await res.json()) as ResourcesResponse;
  // V2 names hospital capacity `beds_total`; the UI reads `capacity`.
  body.hospitals = (body.hospitals ?? []).map((h) => ({ ...h, capacity: h.capacity ?? h.beds_total }));
  return body;
}

export async function fetchRecommendations(
  token: string | null,
  statusOrFilters?: RecommendationStatus | { status?: string; severity?: string }
): Promise<Recommendation[]> {
  const filters =
    typeof statusOrFilters === "string" ? { status: statusOrFilters } : statusOrFilters;
  const params = new URLSearchParams();
  if (filters?.status) params.set("status", filters.status);
  if (filters?.severity) params.set("severity", filters.severity);
  const qs = params.toString();
  const url = qs
    ? `${API_BASE}/api/v1/recommendations?${qs}`
    : `${API_BASE}/api/v1/recommendations`;
  const res = await authFetch(url, token);
  if (!res.ok) throw new Error(`recommendations fetch failed: ${res.status}`);
  return ((await res.json()) as WireRecommendation[]).map(toRecommendation);
}

export async function fetchRecommendationCounts(
  token: string | null
): Promise<RecommendationCounts> {
  const res = await authFetch(`${API_BASE}/api/v1/recommendations/counts`, token);
  if (!res.ok) throw new Error(`recommendation counts fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchRecommendationTrail(
  token: string | null,
  recId: string
): Promise<TrailEntry[]> {
  const res = await authFetch(`${API_BASE}/api/v1/recommendations/${recId}/trail`, token);
  if (!res.ok) throw new Error(`recommendation trail fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchCommandSummary(token: string | null): Promise<CommandSummary> {
  const res = await authFetch(`${API_BASE}/api/v1/command/summary`, token);
  if (!res.ok) throw new Error(`command summary fetch failed: ${res.status}`);
  const body = (await res.json()) as Record<string, unknown>;
  const beds = (body.hospital_beds ?? body.beds ?? {}) as Record<string, number>;
  const shelters = (body.shelter_spaces ?? body.shelters ?? {}) as Record<string, number>;
  const teams = (body.response_teams ?? body.teams ?? {}) as Record<string, number>;
  const ambulances = (body.ambulances ?? {}) as Record<string, number>;
  return {
    hospital_beds: { free: Number(beds.free ?? 0), total: Number(beds.total ?? 0) },
    shelter_spaces: { free: Number(shelters.free ?? 0), total: Number(shelters.total ?? 0) },
    response_teams: {
      ready: Number(teams.ready ?? 0),
      dispatched: Number(teams.dispatched ?? teams.out ?? 0),
    },
    ambulances: { available: Number(ambulances.available ?? 0), total: Number(ambulances.total ?? 0) },
  };
}

function severityScoreFromLevel(level: string): number {
  const up = level.toUpperCase();
  if (up === "CRITICAL") return 0.9;
  if (up === "HIGH") return 0.7;
  if (up === "MEDIUM" || up === "MODERATE") return 0.45;
  return 0.2;
}

export async function fetchSentAlerts(token: string | null): Promise<SentAlert[]> {
  const res = await authFetch(`${API_BASE}/api/v1/alerts`, token);
  if (!res.ok) throw new Error(`alerts fetch failed: ${res.status}`);
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return rows
    .map((a) => {
      const level = String(a.level ?? a.severity ?? "HIGH");
      return {
        id: String(a.id),
        incident_id: String(a.incident_id ?? ""),
        level,
        severity:
          typeof a.severity === "number"
            ? a.severity
            : typeof a.severity_score === "number"
              ? a.severity_score
              : severityScoreFromLevel(level),
        recipient: String(
          a.recipient ?? a.agency_name ?? a.target_agency ?? "Target agency"
        ),
        message: String(a.message ?? a.title ?? ""),
        status: String(a.status ?? "sent").toLowerCase(),
        created_at: utc(String(a.created_at ?? new Date().toISOString())),
      };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function fetchActivity(token: string | null, limit = 50): Promise<ActivityItem[]> {
  const res = await authFetch(`${API_BASE}/api/v1/activity?limit=${limit}`, token);
  if (!res.ok) throw new Error(`activity fetch failed: ${res.status}`);
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return rows.map((entry, idx) => ({
    id: String(entry.id ?? `act-${idx}`),
    timestamp: utc(String(entry.timestamp ?? entry.created_at ?? new Date().toISOString())),
    text: String(entry.text ?? entry.message ?? entry.summary ?? entry.action ?? ""),
    actor: typeof entry.actor === "string" ? entry.actor : undefined,
  }));
}

export async function fetchIncidents(token: string | null): Promise<IncidentSummary[]> {
  const res = await authFetch(`${API_BASE}/api/v1/incidents`, token);
  if (!res.ok) throw new Error(`incidents fetch failed: ${res.status}`);
  return ((await res.json()) as WireIncident[]).map(toIncidentSummary);
}

export async function fetchIncidentState(
  token: string | null,
  incidentId: string
): Promise<IncidentState> {
  const res = await authFetch(`${API_BASE}/api/v1/incidents/${incidentId}/state`, token);
  if (!res.ok) throw new Error(`incident state fetch failed: ${res.status}`);
  return toIncidentState(incidentId, await res.json());
}

export async function fetchForecast(token: string | null, incidentId: string): Promise<IncidentForecast> {
  const res = await authFetch(`${API_BASE}/api/v1/incidents/${incidentId}/forecast`, token);
  if (!res.ok) throw new Error(`forecast fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchTimeline(token: string | null, hours = 6): Promise<TimelineEvent[]> {
  const res = await authFetch(`${API_BASE}/api/v1/incidents/timeline?hours=${hours}`, token);
  if (!res.ok) throw new Error(`timeline fetch failed: ${res.status}`);
  const body = (await res.json()) as { events: TimelineEvent[] };
  return body.events.map((e) => ({ ...e, received_at: utc(e.received_at) }));
}

export interface AuditFilters {
  action?: string; // prefix, e.g. "resource_"
  actorType?: "USER" | "AGENT" | "SYSTEM" | "DEVICE";
  since?: string; // ISO time
  until?: string;
  limit?: number; // backend default 500, max 5000
}

function auditQuery(f: AuditFilters = {}): string {
  const qs = new URLSearchParams();
  if (f.action) qs.set("action", f.action);
  if (f.actorType) qs.set("actor_type", f.actorType);
  if (f.since) qs.set("since", f.since);
  if (f.until) qs.set("until", f.until);
  if (f.limit) qs.set("limit", String(f.limit));
  const q = qs.toString();
  return q ? `?${q}` : "";
}

export async function fetchAudit(token: string | null, filters: AuditFilters = {}): Promise<AuditEntry[]> {
  const res = await authFetch(`${API_BASE}/api/v1/audit${auditQuery(filters)}`, token);
  if (!res.ok) throw new Error(`audit fetch failed: ${res.status}`);
  const rows = ((await res.json()) as WireAudit[]).map(toAuditEntry);
  // The API returns newest-first; AuditPage expects oldest-first and reverses.
  return rows.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export async function fetchMetrics(token: string | null): Promise<MetricsSummary> {
  const res = await authFetch(`${API_BASE}/api/v1/metrics`, token);
  if (!res.ok) throw new Error(`metrics fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchAgentHealth(token: string | null): Promise<AgentHealth[]> {
  const res = await authFetch(`${API_BASE}/api/v1/agents/health`, token);
  if (!res.ok) throw new Error(`agent health fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchCitizenReports(
  token: string | null,
  incidentId?: string
): Promise<CitizenReport[]> {
  const url = incidentId
    ? `${API_BASE}/api/v1/citizen/reports?incident_id=${encodeURIComponent(incidentId)}`
    : `${API_BASE}/api/v1/citizen/reports`;
  const res = await authFetch(url, token);
  if (!res.ok) throw new Error(`citizen reports fetch failed: ${res.status}`);
  return ((await res.json()) as CitizenReport[]).map((r) => ({ ...r, timestamp: utc(r.timestamp) }));
}

export async function fetchSeverityGeojson(token: string | null, incidentId: string) {
  const res = await authFetch(`${API_BASE}/api/v1/incidents/${incidentId}/severity`, token);
  if (!res.ok) throw new Error(`severity fetch failed: ${res.status}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export async function approveRecommendation(
  token: string | null,
  recId: string
): Promise<Recommendation> {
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
  const trimmed = reason.trim();
  if (!trimmed) throw new Error("Rejection reason is required.");
  const res = await authFetch(`${API_BASE}/api/v1/recommendations/${recId}/reject`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason: trimmed }),
  });
  if (!res.ok) throw new ApiError(`reject failed: ${res.status}`, res.status);
  return toRecommendation(await res.json());
}

export async function undoRecommendation(
  token: string | null,
  recId: string
): Promise<Recommendation> {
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

export async function fetchAlerts(
  token: string | null,
  filters: AlertQueryFilters = {}
): Promise<AlertItem[]> {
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
  const res = await authFetch(`${API_BASE}/api/v1/alerts/${alertId}/deliveries`, token);
  if (!res.ok) throw new ApiError(`deliveries fetch failed: ${res.status}`, res.status);
  return res.json();
}

export async function acknowledgeAlert(
  token: string | null,
  alertId: string
): Promise<AlertItem> {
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

export type IncidentStatus = "DETECTED" | "ASSESSING" | "ACTIVE" | "CONTAINED" | "RESOLVED" | "CLOSED";

// Operator+; the backend audits every change.
export async function updateIncidentStatus(
  token: string | null,
  incidentId: string,
  status: IncidentStatus
): Promise<IncidentSummary> {
  const res = await authFetch(`${API_BASE}/api/v1/incidents/${incidentId}/status`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new ApiError(`status change failed: ${res.status}`, res.status);
  return toIncidentSummary(await res.json());
}

export type ResourceUpdate = { status: string } | { free_beds: number } | { occupied: number };

// Operator+, own agency only (admins: any); the backend audits every change
// and answers with the item in GET /resources' shape.
export async function updateResource(
  token: string | null,
  category: ResourceCategory,
  id: string,
  change: ResourceUpdate
): Promise<ResourceItem> {
  const res = await authFetch(`${API_BASE}/api/v1/resources/${category}/${id}`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
  });
  if (!res.ok) throw new ApiError(`resource update failed: ${res.status}`, res.status);
  const item = (await res.json()) as ResourceItem;
  return category === "hospitals" ? { ...item, capacity: item.capacity ?? item.beds_total } : item;
}

// ---------------------------------------------------------------------------
// Same-origin server proxies (app/api/*). Device credentials for citizen
// chat and reports live in SERVER env only — they are never
// shipped to the browser.
// ---------------------------------------------------------------------------

export async function postCitizenChat(message: string, language = "en"): Promise<CitizenChatReply> {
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
  const res = await fetch("/api/citizen-report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
  });
  if (!res.ok) throw new Error(`citizen report failed: ${res.status}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// Accounts (SEC-1): public request forms go through same-origin proxies; admin
// review and password change go straight to the API with the bearer token.
// ---------------------------------------------------------------------------

async function postPublic(path: string, body: unknown): Promise<void> {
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

export async function changePassword(
  token: string | null,
  current: string,
  next: string
): Promise<{ accessToken?: string }> {
  const res = await fetch(`${API_BASE}/api/v1/auth/change-password`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ current_password: current, new_password: next }),
  });
  if (res.status === 204) return {};
  if (res.ok) {
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const accessToken =
      typeof body?.access_token === "string"
        ? body.access_token
        : typeof body?.token === "string"
          ? body.token
          : undefined;
    return { accessToken };
  }
  const errRaw = await res.json().catch(() => null);
  const err = unwrapErrorPayload(errRaw);
  const serverMsg = typeof err.message === "string" ? err.message : undefined;
  if (res.status === 422) {
    throw new Error(
      serverMsg ?? "New password must be at least 10 characters and different from the current one."
    );
  }
  if (res.status === 401) {
    if (err.code === "token_expired" || err.code === "invalid_token") {
      if (typeof window !== "undefined") window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
    }
    throw new Error(serverMsg ?? "Current password is incorrect.");
  }
  throw new Error(serverMsg ?? "Could not change password.");
}

export async function fetchAccessRequests(token: string | null): Promise<AccessRequest[]> {
  const res = await authFetch(`${API_BASE}/api/v1/access/requests`, token);
  if (!res.ok) throw new Error(`access requests fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchAgencies(token: string | null): Promise<AgencyOption[]> {
  const res = await authFetch(`${API_BASE}/api/v1/access/agencies`, token);
  if (!res.ok) throw new Error(`agencies fetch failed: ${res.status}`);
  return res.json();
}

export async function approveAccessRequest(
  token: string | null,
  id: string,
  opts: { agency_id?: string; role?: string }
): Promise<{ email: string; temporary_password: string }> {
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
  const res = await pollRequest(`${API_BASE}/api/v1/ingestion/poll/status`, token);
  const body = (await res.json()) as PollStatusMap;
  for (const entry of Object.values(body)) {
    if (entry?.last_run) entry.last_run = utc(entry.last_run);
  }
  return body;
}

export async function triggerPoll(token: string | null, source: PollSource): Promise<PollResult> {
  const res = await pollRequest(`${API_BASE}/api/v1/ingestion/poll/${source}`, token, { method: "POST" });
  return res.json();
}

export interface PollRun extends PollResult {
  source: PollSource;
  run_at: string;
}

// GET /api/v1/ingestion/poll/history (admin): recent runs, newest first. In
// backend memory like /poll/status, so it starts empty after a restart.
export async function fetchPollHistory(token: string | null, limit = 100): Promise<PollRun[]> {
  const res = await pollRequest(`${API_BASE}/api/v1/ingestion/poll/history?limit=${limit}`, token);
  const body = (await res.json()) as { runs: PollRun[] };
  return body.runs.map((r) => ({ ...r, run_at: utc(r.run_at) }));
}

export interface PollConfig {
  enabled: boolean;
  interval_seconds: number;
  min_magnitude: number;
  points: { name: string; lat: number; lon: number }[];
  bbox: { min_lon: number; min_lat: number; max_lon: number; max_lat: number };
}

// GET /api/v1/ingestion/poll/config (admin): what the pollers cover.
export async function fetchPollConfig(token: string | null): Promise<PollConfig> {
  const res = await pollRequest(`${API_BASE}/api/v1/ingestion/poll/config`, token);
  return res.json();
}

// ---------------------------------------------------------------------------
// Page actions added with the security audit (backend-v2 PR "pages live").
// ---------------------------------------------------------------------------

async function jsonRequest<T>(token: string | null, path: string, method: string, body?: unknown): Promise<T> {
  const res = await authFetch(`${API_BASE}${path}`, token, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = unwrapErrorPayload(await res.json().catch(() => null));
    const msg = typeof detail.message === "string" ? detail.message : `${method} ${path} failed: ${res.status}`;
    throw new ApiError(msg, res.status);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

// Citizens page: operator marks a report verified or dismissed.
export async function reviewCitizenReport(
  token: string | null,
  eventId: string,
  status: ReviewStatus
): Promise<Pick<CitizenReport, "event_id" | "review_status" | "reviewed_by" | "reviewed_at">> {
  const out = await jsonRequest<{ event_id: string; review_status: ReviewStatus; reviewed_by: string | null; reviewed_at: string | null }>(
    token, `/api/v1/citizen/reports/${encodeURIComponent(eventId)}`, "PATCH", { status });
  return { ...out, reviewed_at: out.reviewed_at ? utc(out.reviewed_at) : null };
}

// Resources page: set how much of a supply the user's own agency holds.
// Returns the new totals across agencies.
export async function updateSupply(token: string | null, category: string, quantity: number): Promise<Record<string, number>> {
  return jsonRequest(token, `/api/v1/resources/supplies/${encodeURIComponent(category)}`, "PATCH", { quantity });
}

// Resources page: send a team or ambulance to an incident, or release it
// (incidentId null). The unit becomes deployed/dispatched or available.
export async function assignResource(
  token: string | null,
  category: "teams" | "ambulances",
  id: string,
  incidentId: string | null
): Promise<ResourceItem> {
  return jsonRequest(token, `/api/v1/resources/${category}/${encodeURIComponent(id)}/assign`, "POST", {
    incident_id: incidentId,
  });
}

// Settings page: where alerts go besides the console. Targets come back
// masked; admins add, pause and remove them.
export interface AlertChannel {
  id: string;
  agency_id: string;
  channel: "email" | "webhook";
  target_masked: string;
  enabled: boolean;
}

export async function fetchChannels(token: string | null, agencyId?: string): Promise<AlertChannel[]> {
  const q = agencyId ? `?agency_id=${encodeURIComponent(agencyId)}` : "";
  return jsonRequest(token, `/api/v1/channels${q}`, "GET");
}

export async function addChannel(
  token: string | null,
  body: { agency_id: string; channel: "email" | "webhook"; target: string }
): Promise<AlertChannel> {
  return jsonRequest(token, "/api/v1/channels", "POST", body);
}

export async function setChannelEnabled(token: string | null, id: string, enabled: boolean): Promise<AlertChannel> {
  return jsonRequest(token, `/api/v1/channels/${encodeURIComponent(id)}`, "PATCH", { enabled });
}

export async function removeChannel(token: string | null, id: string): Promise<void> {
  await jsonRequest<void>(token, `/api/v1/channels/${encodeURIComponent(id)}`, "DELETE");
}

// Settings page: sign out every device (all existing tokens stop working,
// this one included).
export async function logoutAll(token: string | null): Promise<void> {
  await jsonRequest<void>(token, "/api/v1/auth/logout-all", "POST");
}

// Access page: team list and account changes (admin only).
export interface ManagedUser {
  id: string;
  email: string;
  role: "ADMIN" | "OPERATOR" | "VIEWER";
  agency_id: string;
  agency_name: string | null;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string | null;
}

export async function fetchUsers(token: string | null): Promise<ManagedUser[]> {
  return jsonRequest(token, "/api/v1/users", "GET");
}

export async function updateUser(
  token: string | null,
  id: string,
  change: { role?: ManagedUser["role"]; agency_id?: string; is_active?: boolean }
): Promise<ManagedUser> {
  return jsonRequest(token, `/api/v1/users/${encodeURIComponent(id)}`, "PATCH", change);
}

export async function resetUserPassword(token: string | null, id: string): Promise<{ email: string; temporary_password: string }> {
  return jsonRequest(token, `/api/v1/users/${encodeURIComponent(id)}/reset-password`, "POST");
}
