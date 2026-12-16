export type RecommendationStatus = "pending" | "approved" | "rejected" | "overridden" | "expired";

export interface EvidenceItem {
  id: string;
  label: string;
  source?: string;
  observed_at?: string;
  weight?: number;
}

export type EvidenceEntry = {
  id?: string;
  label: string;
  source?: string;
  observed_at?: string;
  weight?: number;
};

export interface RecipientItem {
  id: string;
  name: string;
  channel?: string;
}

export type RecipientEntry = {
  id?: string;
  name: string;
  channel: string;
};

export interface TrailEntry {
  id?: string;
  time: string;
  label: string;
  actor?: string;
  pending?: boolean;
}

export interface Recommendation {
  rec_id: string;
  incident_id: string;
  incident_code?: string;
  source_summary?: string;
  agent_id: string;
  action: string;
  kind?: string;
  title?: string;
  summary?: string;
  rationale: string;
  confidence: number;
  severity: number;
  status: RecommendationStatus;
  created_at: string;
  evidence: string[];
  evidenceItems?: EvidenceItem[];
  evidence_items?: EvidenceEntry[];
  resources_used?: string | string[];
  alternatives?: string;
  recipients?: Array<RecipientItem | RecipientEntry>;
  decided_by?: string | null;
  decided_at?: string | null;
  reject_reason?: string | null;
  geo?: { type: "Point"; coordinates: [number, number] } | null;
  details?: Record<string, unknown> & {
    route_line?: [number, number][];
    blocked?: boolean;
  };
  target_agency?: string | null;
}

export interface RecommendationCounts {
  pending: number;
  approved: number;
  rejected: number;
}

export type AlertSeverityLevel = "critical" | "high" | "medium" | "low";

export interface AlertChannelSummary {
  channel: "console" | "email" | "webhook" | string;
  label: string;
  status: "ok" | "retrying" | "failed";
}

export interface AlertDeliveryRow {
  id: string;
  recipient: string;
  channel: string;
  status: "delivered" | "retrying" | "failed";
  status_label: string;
  attempts?: number;
  max_attempts?: number;
  status_code?: number | null;
}

export interface AlertItem {
  id: string;
  severity: AlertSeverityLevel;
  severity_score?: number;
  hazard: string;
  title: string;
  source: string;
  location?: string;
  context?: string;
  created_at: string;
  created_at_ist?: string;
  acknowledged_by?: string | null;
  acknowledged_at?: string | null;
  target_agency?: string | null;
  agency_name?: string | null;
  incident_id: string;
  incident_code?: string;
  incident_event_count?: number;
  recommendation_id?: string | null;
  recommendation_status?: string | null;
  channel_summaries: AlertChannelSummary[];
  deliveries?: AlertDeliveryRow[];
}

export interface AlertCounts {
  all: number;
  critical: number;
  high: number;
  unacknowledged: number;
  delivery_failed: number;
}

export interface SentAlert {
  id: string;
  incident_id: string;
  level: string;
  severity: number;
  recipient: string;
  message: string;
  status: string;
  created_at: string;
}

export interface ActivityItem {
  id: string;
  timestamp: string;
  text: string;
  actor?: string;
}

export interface CommandSummary {
  hospital_beds: { free: number; total: number };
  shelter_spaces: { free: number; total: number };
  response_teams: { ready: number; dispatched: number };
  ambulances: { available: number; total: number };
}

// V2: no inline `recommendations` — the socket carries the alert only;
// the frontend re-fetches recommendations on receipt (see
// docs/archive/BACKEND_V2_FRONTEND_COMPATIBILITY.md).
export interface WsAlertsMessage {
  alert_id: string;
  incident_id: string;
  level: string;
  message: string;
}

// Built client-side at login from the V2 token response (the JWT itself only
// carries sub/role/agency_id/exp). `role` is lower-cased for the UI's rank map.
export interface CurrentUser {
  username: string; // login email
  name?: string; // display name when supplied by login response
  role: "admin" | "operator" | "viewer";
  agency: string; // agency display name (falls back to id)
  exp: number; // epoch seconds, from the JWT
  mustChangePassword?: boolean; // admin-issued temporary password
}

export interface ResourceItem {
  id: string;
  name?: string;
  lat: number;
  lon: number;
  [key: string]: unknown;
}

export type ResourceCategory = "hospitals" | "shelters" | "teams" | "ambulances";

// supplies added via BE-3 (tracker 3.11.6.5) — food/water/blankets counts,
// not per-item like the other four categories.
export type ResourcesResponse = Record<ResourceCategory, ResourceItem[]> & {
  supplies?: Record<string, number>;
};

export interface Conflict {
  agents: string[];
  target: string;
  values: Record<string, string>;
  recs: string[];
  rationale: string;
}

// GET /incidents/{id} returns the raw blackboard: one Recommendation per
// agent id that has reported, plus a "conflicts" array (AC-4).
export interface IncidentState {
  conflicts?: Conflict[];
  [agentId: string]: Recommendation | Conflict[] | undefined;
}

// GET /incidents (tracker 3.11.6.2 / BE-1) — one row per known incident.
export interface IncidentSummary {
  incident_id: string;
  lat: number | null;
  lon: number | null;
  last_ts: number; // epoch seconds
  count: number;
  state: string | null;
  district: string | null;
  // GET /incidents sends both; older mock fixtures don't, so they're optional.
  severity?: number;
  status?: string; // DETECTED | ASSESSING | ACTIVE | CONTAINED | RESOLVED | CLOSED
}

// GET /incidents/timeline (map replay bar + weather card).
export interface TimelineEvent {
  id: string;
  incident_id: string | null;
  source_type: string;
  received_at: string;
  latitude: number | null;
  longitude: number | null;
  weather?: {
    location?: string;
    temp_c?: number;
    humidity_pct?: number;
    wind_speed_kmh?: number;
    alert?: string;
  };
}

// GET /metrics (tracker 3.8, operator+).
export interface MetricsSummary {
  routes: Record<string, { count: number; avg_latency_ms: number; p95_latency_ms: number }>;
  recommendation_acceptance_rate: number | null;
}

// POST /citizen/chat (AG-7, open endpoint — tracker 3.11.6.8).
export interface CitizenChatReply {
  reply: string;
  language: string;
  llm_used: boolean;
  sources?: string[];
  /** True when the reply is not in the language the citizen asked for. */
  language_fallback?: boolean;
}

// GET /api/v1/agents/health (PRD resilience: agent failures are visible).
export interface AgentHealth {
  agent_id: string;
  status: string;
  last_run: string | null;
  execution_count: number;
  failure_count: number;
  average_latency_ms: number;
  degraded_mode: boolean;
  last_error: string | null;
}

// GET /audit (tracker 3.11.6.10 / BE-2, admin-only).
export interface AuditEntry {
  actor: string;
  action: string;
  target: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  timestamp: string;
}

export interface CitizenReport {
  event_id: string;
  incident_id: string;
  reporter_id: string;
  message: string;
  claimed_severity: number;
  confidence: number;
  flagged_for_review: boolean;
  timestamp: string;
  // Operator review: pending until someone verifies or dismisses it.
  review_status?: ReviewStatus;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
}

export type ReviewStatus = "pending" | "verified" | "dismissed";

export interface ForecastHorizon {
  hours: number;
  predicted_value: number;
  predicted_severity: number;
}

// PRD DS-2. `insufficient_data` is a normal answer, not an error.
export interface IncidentForecast {
  status: "ok" | "insufficient_data";
  metric: string;
  method: string;
  n_points: number;
  reason?: string;
  sensor_id?: string;
  unit?: string;
  trend?: "rising" | "falling" | "steady";
  slope_per_hour?: number;
  current_value?: number;
  current_severity?: number;
  fit_r2?: number;
  confidence?: "low" | "moderate";
  as_of?: string;
  horizons: ForecastHorizon[];
  disclaimer?: string;
}

// SEC-1 access requests (admin-approved signup / password reset).
export interface AccessRequest {
  id: string;
  kind: "SIGNUP" | "RESET";
  status: "PENDING" | "APPROVED" | "REJECTED";
  email: string;
  full_name: string | null;
  agency_text: string | null;
  requested_role: string | null;
  created_at: string | null;
  decided_at: string | null;
}

export interface AgencyOption {
  id: string;
  name: string;
}
