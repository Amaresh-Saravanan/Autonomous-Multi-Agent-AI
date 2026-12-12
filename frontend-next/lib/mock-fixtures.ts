// ponytail: static-ish fixtures for NEXT_PUBLIC_MOCK_DATA=true (presentation
// mode). Mirrors the shapes lib/api.ts normally builds from backend-v2 wire
// responses — swap out when every section has a real, working data path
// (today several don't: no events-by-id endpoint, worker queue needs Redis).
// Timestamps are computed relative to module load so a demo run on any date
// still reads as "just happened" instead of a fixed past date.

import type { PollStatusMap } from "./api";
import type {
  AccessRequest,
  ActivityItem,
  AgencyOption,
  AgentHealth,
  AuditEntry,
  CitizenChatReply,
  CommandSummary,
  Conflict,
  CitizenReport,
  IncidentForecast,
  IncidentState,
  IncidentSummary,
  MetricsSummary,
  Recommendation,
  ResourcesResponse,
  SentAlert,
} from "./types";

export const INC_1 = "incident-demo-001"; // Chennai Central flood
export const INC_2 = "incident-demo-002"; // Adyar storm, early triage

const NOW = Date.now();
function minutesAgo(mins: number): string {
  return new Date(NOW - mins * 60_000).toISOString();
}
function epoch(iso: string): number {
  return Date.parse(iso) / 1000;
}

export const MOCK_RECOMMENDATIONS: Recommendation[] = [
  {
    rec_id: "rec-demo-ag8-1",
    incident_id: INC_1,
    agent_id: "AG-8",
    action: "situation_summary",
    kind: "SITUATION SUMMARY",
    title: "Flood event, Chennai",
    summary:
      "Active for 45 minutes and getting worse by 0.12 an hour. Running without an AI key, so this uses fixed rules.",
    rationale:
      "Flood event active 45 minutes. Severity trending up (+0.12/hr). AG-7 running on rule-based fallback (no LLM key).",
    confidence: 0.7,
    severity: 0.85,
    status: "pending",
    created_at: minutesAgo(12),
    evidence: ["Water gauge WL-104 (2.8m)", "Satellite flood pass #21"],
    evidenceItems: [
      { id: "evt-wl104", label: "Water gauge WL-104 (2.8m)" },
      { id: "evt-sat-021", label: "Satellite flood pass #21" },
    ],
    recipients: [
      { id: "hosp-1", name: "City General Hospital" },
      { id: "hosp-2", name: "Adyar Community Hospital" },
    ],
    geo: { type: "Point", coordinates: [80.2707, 13.0827] },
    details: {},
    target_agency: null,
  },
  {
    rec_id: "rec-demo-ag5-1",
    incident_id: INC_1,
    agent_id: "AG-5",
    action: "allocate_resources",
    kind: "ALLOCATE RESOURCES",
    title: "Send Water Rescue R-04 to Adyar",
    summary:
      "Adyar has the lowest bed count and the fastest rising water. R-04 is the nearest team that is free.",
    rationale:
      "Adyar has the lowest bed count and the fastest rising water. R-04 is the nearest team that is free.",
    confidence: 0.83,
    severity: 0.8,
    status: "pending",
    created_at: minutesAgo(16),
    evidence: ["Water gauge WL-104 (2.8m)", "Rescue Team R-04 ready"],
    evidenceItems: [
      { id: "evt-wl104", label: "Water gauge WL-104 (2.8m)" },
      { id: "res-team-r04", label: "Rescue Team R-04 ready" },
    ],
    recipients: [{ id: "hosp-2", name: "Adyar Community Hospital" }],
    geo: { type: "Point", coordinates: [80.268, 13.078] },
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-ag6-1",
    incident_id: INC_1,
    agent_id: "AG-6",
    action: "reroute_traffic",
    kind: "ROUTE OPTIMISATION",
    title: "Plan the rescue route",
    summary:
      "The coast road is clear. The inland road is flooding, so teams should avoid it.",
    rationale: "Main Road blocked by flood water; rerouting via the coastal bypass.",
    confidence: 0.76,
    severity: 0.75,
    status: "pending",
    created_at: minutesAgo(20),
    evidence: ["Route blockage report #07", "Water gauge WL-104 (2.8m)"],
    evidenceItems: [
      { id: "evt-route-07", label: "Route blockage report #07" },
      { id: "evt-wl104", label: "Water gauge WL-104 (2.8m)" },
    ],
    recipients: [{ id: "team-r04", name: "Water Rescue Team R-04" }],
    geo: { type: "Point", coordinates: [80.265, 13.079] },
    details: {
      route_line: [
        [80.2707, 13.0827],
        [80.265, 13.079],
        [80.26, 13.075],
      ],
      blocked: true,
    },
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-ag4-1",
    incident_id: INC_1,
    agent_id: "AG-4",
    action: "alert_hospital",
    kind: "MEDICAL COORDINATION",
    title: "Check hospital capacity",
    summary:
      "Two hospitals will fill within about 3 hours at the current rate. Ask City General to free beds.",
    rationale:
      "Two hospitals will fill within about 3 hours at the current rate. Ask City General to free beds.",
    confidence: 0.64,
    severity: 0.45,
    status: "pending",
    created_at: minutesAgo(24),
    evidence: ["Adyar bed count (2 free)", "3h flood intake forecast"],
    evidenceItems: [
      { id: "res-hosp-02", label: "Adyar bed count (2 free)" },
      { id: "evt-forecast", label: "3h flood intake forecast" },
    ],
    recipients: [{ id: "hosp-1", name: "City General Hospital" }],
    geo: { type: "Point", coordinates: [80.265, 13.07] },
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-ag3-1",
    incident_id: INC_1,
    agent_id: "AG-3",
    action: "dispatch_rescue_team",
    kind: "ALERT HOSPITALS",
    title: "Warn City General Hospital",
    summary:
      "Sent at 10:41 after the first water-level reading crossed the limit.",
    rationale: "Sent after the first water-level reading crossed the threshold.",
    confidence: 0.81,
    severity: 0.72,
    status: "approved",
    decided_by: "Demo Operator",
    decided_at: minutesAgo(27),
    created_at: minutesAgo(32),
    evidence: ["Sensor reading WL-101", "Sensor reading WL-102"],
    evidenceItems: [
      { id: "evt-wl101", label: "Sensor reading WL-101" },
      { id: "evt-wl102", label: "Sensor reading WL-102" },
    ],
    recipients: [{ id: "hosp-1", name: "City General Hospital" }],
    geo: { type: "Point", coordinates: [80.272, 13.075] },
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-ag2-1",
    incident_id: INC_1,
    agent_id: "AG-2",
    action: "assess_damage",
    kind: "SHELTER PLANNING",
    title: "Open T. Nagar Community Hall",
    summary:
      "Rejected: the hall is not in the flood zone and has no extra demand yet.",
    rationale: "Satellite pass 114 shows standing water across 3 city blocks.",
    confidence: 0.52,
    severity: 0.42,
    status: "rejected",
    decided_by: "Demo Operator",
    decided_at: minutesAgo(34),
    reject_reason: "Hall is outside the flood zone and has no extra demand yet.",
    created_at: minutesAgo(42),
    evidence: ["Shelter T. Nagar status", "3h shelter demand forecast"],
    evidenceItems: [
      { id: "res-shelter-02", label: "Shelter T. Nagar status" },
      { id: "evt-forecast", label: "3h shelter demand forecast" },
    ],
    recipients: [{ id: "shelter-2", name: "T. Nagar Community Hall" }],
    geo: { type: "Point", coordinates: [80.269, 13.081] },
    details: {},
    target_agency: null,
  },
  {
    rec_id: "rec-demo-ag1-1",
    incident_id: INC_1,
    agent_id: "AG-1",
    action: "classify_disaster",
    kind: "EVENT CLASSIFICATION",
    title: "Confirm flood threshold breach",
    summary:
      "Water level sensor WL-042 reading 2.8m, 1.4m above flood threshold.",
    rationale:
      "Water level sensor WL-042 reading 2.8m, 1.4m above flood threshold. Classified as FLOOD; severity trending up.",
    confidence: 0.91,
    severity: 0.88,
    status: "approved",
    decided_by: "Demo Operator",
    decided_at: minutesAgo(45),
    created_at: minutesAgo(48),
    evidence: ["Sensor WL-042 (2.8m)", "Historical surge baseline"],
    evidenceItems: [
      { id: "evt-wl042-014", label: "Sensor WL-042 (2.8m)" },
      { id: "evt-wl042-015", label: "Historical surge baseline" },
    ],
    recipients: [{ id: "agency-1", name: "City Emergency Management" }],
    geo: { type: "Point", coordinates: [80.2707, 13.0827] },
    details: {},
    target_agency: null,
  },
  // Second, lower-severity incident still in early triage.
  {
    rec_id: "rec-demo-ag1-2",
    incident_id: INC_2,
    agent_id: "AG-1",
    action: "classify_disaster",
    kind: "EARLY TRIAGE",
    title: "Monitor Adyar squall line",
    summary:
      "Citizen report corroborated by Weather Station WS-04 (wind 42km/h, heavy rain).",
    rationale:
      "Citizen report corroborated by nearby Weather Station WS-04 (wind 42km/h, heavy rain). Classified as STORM; confidence low pending more sensor data.",
    confidence: 0.58,
    severity: 0.2,
    status: "pending",
    created_at: minutesAgo(95),
    evidence: ["Citizen wind report", "Weather station WS-04"],
    evidenceItems: [
      { id: "evt-citizen-002", label: "Citizen wind report" },
      { id: "evt-ws04-003", label: "Weather station WS-04" },
    ],
    recipients: [{ id: "agency-1", name: "City Emergency Management" }],
    geo: { type: "Point", coordinates: [80.2565, 13.0012] },
    details: {},
    target_agency: null,
  },
  {
    rec_id: "rec-demo-ag6-2",
    incident_id: INC_2,
    agent_id: "AG-6",
    action: "monitor_route",
    kind: "ROUTE MONITORING",
    title: "Keep Adyar bridge approach open",
    summary: "Adyar bridge approach clear; no rerouting needed yet.",
    rationale: "Adyar bridge approach clear; no rerouting needed yet.",
    confidence: 0.6,
    severity: 0.22,
    status: "approved",
    decided_by: "Demo Operator",
    decided_at: minutesAgo(88),
    created_at: minutesAgo(90),
    evidence: ["Citizen wind report"],
    evidenceItems: [{ id: "evt-citizen-002", label: "Citizen wind report" }],
    recipients: [{ id: "team-m02", name: "Medical Response Team M-02" }],
    geo: { type: "Point", coordinates: [80.254, 13.003] },
    details: {
      route_line: [
        [80.2565, 13.0012],
        [80.254, 13.003],
      ],
      blocked: false,
    },
    target_agency: null,
  },
];

const MOCK_CONFLICTS: Record<string, Conflict[]> = {
  [INC_1]: [
    {
      agents: ["AG-3", "AG-5"],
      target: "city_emergency_mgmt",
      values: { AG_3: "water-rescue team + boat", AG_5: "ambulance + shelter beds" },
      recs: ["rec-demo-ag3-1", "rec-demo-ag5-1"],
      rationale: "AG-3 and AG-5 both targeted the same agency with different resource requests in the same window.",
    },
  ],
};

export const MOCK_INCIDENTS: IncidentSummary[] = [
  {
    incident_id: INC_1,
    lat: 13.0827,
    lon: 80.2707,
    last_ts: epoch(minutesAgo(27)),
    count: 14,
    state: "Tamil Nadu",
    district: "Chennai Central",
  },
  {
    incident_id: INC_2,
    lat: 13.0012,
    lon: 80.2565,
    last_ts: epoch(minutesAgo(90)),
    count: 3,
    state: "Tamil Nadu",
    district: "Adyar",
  },
];

export function mockIncidentState(
  incidentId: string,
  recs: Recommendation[] = MOCK_RECOMMENDATIONS
): IncidentState {
  const state: IncidentState = { conflicts: MOCK_CONFLICTS[incidentId] ?? [] };
  recs.filter((r) => r.incident_id === incidentId).forEach((r) => {
    state[r.agent_id] = r;
  });
  return state;
}

const MOCK_FORECASTS: Record<string, IncidentForecast> = {
  [INC_1]: {
    status: "ok",
    metric: "water_level",
    method: "linear_regression",
    n_points: 12,
    sensor_id: "wl-042",
    unit: "m",
    trend: "rising",
    slope_per_hour: 0.18,
    current_value: 2.8,
    current_severity: 0.88,
    fit_r2: 0.91,
    confidence: "moderate",
    as_of: minutesAgo(20),
    horizons: [
      { hours: 1, predicted_value: 2.98, predicted_severity: 0.9 },
      { hours: 3, predicted_value: 3.34, predicted_severity: 0.95 },
      { hours: 6, predicted_value: 3.88, predicted_severity: 0.99 },
    ],
    disclaimer: "Projection based on limited sensor history — treat as directional, not exact.",
  },
  [INC_2]: {
    status: "insufficient_data",
    metric: "wind_speed",
    method: "linear_regression",
    n_points: 2,
    reason: "Fewer than 5 readings available for this incident yet.",
    horizons: [],
  },
};

export function mockForecast(incidentId: string): IncidentForecast {
  return (
    MOCK_FORECASTS[incidentId] ?? {
      status: "insufficient_data",
      metric: "unknown",
      method: "linear_regression",
      n_points: 0,
      reason: "No sensor history for this incident.",
      horizons: [],
    }
  );
}

const MOCK_CITIZEN_REPORTS: CitizenReport[] = [
  {
    event_id: "evt-citizen-001",
    incident_id: INC_1,
    reporter_id: "anon-7781",
    message: "Water entering ground floor on Mount Road, need help.",
    claimed_severity: 0.85,
    confidence: 0.8,
    flagged_for_review: false,
    timestamp: minutesAgo(45),
  },
  {
    event_id: "evt-citizen-003",
    incident_id: INC_1,
    reporter_id: "anon-9043",
    message: "Report says minor puddling only near the same block, seems exaggerated.",
    claimed_severity: 0.2,
    confidence: 0.2,
    flagged_for_review: true,
    timestamp: minutesAgo(40),
  },
  {
    event_id: "evt-citizen-002",
    incident_id: INC_2,
    reporter_id: "anon-2214",
    message: "Strong winds knocked down a tree near Adyar bridge.",
    claimed_severity: 0.5,
    confidence: 0.5,
    flagged_for_review: false,
    timestamp: minutesAgo(97),
  },
];

export function mockCitizenReports(incidentId?: string): CitizenReport[] {
  return incidentId ? MOCK_CITIZEN_REPORTS.filter((r) => r.incident_id === incidentId) : MOCK_CITIZEN_REPORTS;
}

export const MOCK_AUDIT_ENTRIES: AuditEntry[] = [
  {
    actor: "admin:admin@example.com",
    action: "approve_access_request",
    target: "req-mock-3",
    before: { status: "PENDING" },
    after: { status: "APPROVED", role: "OPERATOR" },
    timestamp: minutesAgo(960),
  },
  {
    actor: "operator:ops1@example.com",
    action: "approve",
    target: "rec-demo-ag1-1",
    before: { status: "pending" },
    after: { status: "approved" },
    timestamp: minutesAgo(47),
  },
  {
    actor: "operator:ops1@example.com",
    action: "approve",
    target: "rec-demo-ag2-1",
    before: { status: "pending" },
    after: { status: "approved" },
    timestamp: minutesAgo(41),
  },
  {
    actor: "operator:ops1@example.com",
    action: "approve",
    target: "rec-demo-ag4-1",
    before: { status: "pending" },
    after: { status: "approved" },
    timestamp: minutesAgo(35),
  },
  {
    actor: "operator:ops1@example.com",
    action: "approve",
    target: "rec-demo-ag6-1",
    before: { status: "pending" },
    after: { status: "approved" },
    timestamp: minutesAgo(29),
  },
];

export const MOCK_METRICS: MetricsSummary = {
  routes: {
    "/api/v1/ingestion/iot": { count: 42, avg_latency_ms: 38, p95_latency_ms: 95 },
    "/api/v1/ingestion/weather": { count: 18, avg_latency_ms: 44, p95_latency_ms: 110 },
    "/api/v1/ingestion/satellite": { count: 6, avg_latency_ms: 210, p95_latency_ms: 340 },
    "/api/v1/ingestion/citizen": { count: 11, avg_latency_ms: 52, p95_latency_ms: 120 },
    "/api/v1/recommendations": { count: 134, avg_latency_ms: 22, p95_latency_ms: 58 },
  },
  recommendation_acceptance_rate: 0.78,
};

export const MOCK_AGENT_HEALTH: AgentHealth[] = [
  { agent_id: "AG-1", status: "OK", last_run: minutesAgo(27), execution_count: 212, failure_count: 0, average_latency_ms: 85, degraded_mode: false, last_error: null },
  { agent_id: "AG-2", status: "OK", last_run: minutesAgo(42), execution_count: 198, failure_count: 1, average_latency_ms: 310, degraded_mode: false, last_error: null },
  { agent_id: "AG-3", status: "OK", last_run: minutesAgo(39), execution_count: 64, failure_count: 0, average_latency_ms: 92, degraded_mode: false, last_error: null },
  { agent_id: "AG-4", status: "OK", last_run: minutesAgo(36), execution_count: 71, failure_count: 0, average_latency_ms: 78, degraded_mode: false, last_error: null },
  { agent_id: "AG-5", status: "OK", last_run: minutesAgo(33), execution_count: 71, failure_count: 0, average_latency_ms: 66, degraded_mode: false, last_error: null },
  { agent_id: "AG-6", status: "OK", last_run: minutesAgo(30), execution_count: 59, failure_count: 0, average_latency_ms: 140, degraded_mode: false, last_error: null },
  { agent_id: "AG-7", status: "DEGRADED", last_run: minutesAgo(25), execution_count: 58, failure_count: 2, average_latency_ms: 140, degraded_mode: true, last_error: "LLM provider unavailable; using rule-based fallback" },
  { agent_id: "AG-8", status: "OK", last_run: minutesAgo(27), execution_count: 212, failure_count: 0, average_latency_ms: 55, degraded_mode: false, last_error: null },
];

export const MOCK_RESOURCES: ResourcesResponse = {
  hospitals: [
    { id: "hosp-1", name: "City General Hospital", lat: 13.07, lon: 80.265, capacity: 40, beds_total: 40, free_beds: 12 },
    { id: "hosp-2", name: "Adyar Community Hospital", lat: 13.005, lon: 80.258, capacity: 15, beds_total: 15, free_beds: 2 },
  ],
  shelters: [
    { id: "shelter-1", name: "Chennai Central Relief Shelter", lat: 13.08, lon: 80.275, capacity: 200, occupied: 85 },
    { id: "shelter-2", name: "T. Nagar Community Hall", lat: 13.041, lon: 80.234, capacity: 120, occupied: 40 },
  ],
  teams: [
    { id: "team-r04", name: "Water Rescue Team R-04", lat: 13.078, lon: 80.268, status: "dispatched" },
    { id: "team-m02", name: "Medical Response Team M-02", lat: 13.05, lon: 80.24, status: "standby" },
  ],
  ambulances: [
    { id: "amb-11", name: "Ambulance 11", lat: 13.083, lon: 80.271, status: "en route" },
    { id: "amb-12", name: "Ambulance 12", lat: 13.002, lon: 80.255, status: "available" },
  ],
  supplies: { food: 5000, water: 12000, blankets: 800 },
};

function gridCell(lat: number, lon: number, d: number, severity: number): GeoJSON.Feature {
  return {
    type: "Feature",
    properties: { severity },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [lon - d, lat - d],
          [lon + d, lat - d],
          [lon + d, lat + d],
          [lon - d, lat + d],
          [lon - d, lat - d],
        ],
      ],
    },
  };
}

const MOCK_SEVERITY_GEOJSON: Record<string, GeoJSON.FeatureCollection> = {
  [INC_1]: {
    type: "FeatureCollection",
    features: [
      gridCell(13.0827, 80.2707, 0.01, 0.92),
      gridCell(13.079, 80.265, 0.01, 0.78),
      gridCell(13.075, 80.26, 0.01, 0.55),
    ],
  },
  [INC_2]: {
    type: "FeatureCollection",
    features: [gridCell(13.0012, 80.2565, 0.008, 0.45)],
  },
};

export function mockSeverityGeojson(incidentId: string): GeoJSON.FeatureCollection {
  return MOCK_SEVERITY_GEOJSON[incidentId] ?? { type: "FeatureCollection", features: [] };
}

export const MOCK_ACCESS_REQUESTS: AccessRequest[] = [
  {
    id: "req-mock-1",
    kind: "SIGNUP",
    status: "PENDING",
    email: "new.operator@example.com",
    full_name: "Priya Raman",
    agency_text: "City Emergency Management",
    requested_role: "OPERATOR",
    created_at: minutesAgo(140),
    decided_at: null,
  },
  {
    id: "req-mock-2",
    kind: "RESET",
    status: "PENDING",
    email: "viewer@example.com",
    full_name: null,
    agency_text: null,
    requested_role: null,
    created_at: minutesAgo(180),
    decided_at: null,
  },
  {
    id: "req-mock-3",
    kind: "SIGNUP",
    status: "APPROVED",
    email: "ops2@example.com",
    full_name: "Karthik Subramaniam",
    agency_text: "Regional Health Department",
    requested_role: "OPERATOR",
    created_at: minutesAgo(1020),
    decided_at: minutesAgo(960),
  },
];

export const MOCK_AGENCIES: AgencyOption[] = [
  { id: "agency-1", name: "City Emergency Management" },
  { id: "agency-2", name: "Regional Health Department" },
];

export const MOCK_POLL_STATUS: PollStatusMap = {
  open_meteo: { last_run: minutesAgo(6), last_count: 4, last_error: null },
  usgs: { last_run: minutesAgo(11), last_count: 0, last_error: null },
  gdacs: { last_run: minutesAgo(23), last_count: 2, last_error: null },
};

export const MOCK_CITIZEN_CHAT_REPLY: CitizenChatReply = {
  reply:
    "Demo reply: move to higher ground and avoid flooded roads. The nearest open shelter is Chennai Central Relief Shelter. Call 112 in an emergency.",
  language: "en",
  llm_used: false,
  sources: ["shelter-1"],
  language_fallback: false,
};

export const MOCK_ALERTS: SentAlert[] = [
  {
    id: "alert-demo-1",
    incident_id: INC_1,
    level: "CRITICAL",
    severity: 0.88,
    recipient: "City General Hospital",
    message: "Flood warning · delivered",
    status: "delivered",
    created_at: minutesAgo(27),
  },
  {
    id: "alert-demo-2",
    incident_id: INC_1,
    level: "HIGH",
    severity: 0.72,
    recipient: "Adyar Community Hospital",
    message: "Heavy rain · not read yet",
    status: "sent",
    created_at: minutesAgo(16),
  },
  {
    id: "alert-demo-3",
    incident_id: INC_1,
    level: "HIGH",
    severity: 0.68,
    recipient: "Chennai Central Relief Shelter",
    message: "Prepare for arrivals · delivered",
    status: "delivered",
    created_at: minutesAgo(11),
  },
];

export const MOCK_ACTIVITY: ActivityItem[] = [
  {
    id: "act-demo-1",
    timestamp: minutesAgo(6),
    text: "AG-7 ran on fixed rules because no AI key is set.",
    actor: "AG-7",
  },
  {
    id: "act-demo-2",
    timestamp: minutesAgo(10),
    text: "Open-Meteo reported a rising water level at the Adyar gauge.",
    actor: "Open-Meteo",
  },
  {
    id: "act-demo-3",
    timestamp: minutesAgo(16),
    text: "Alert to Adyar Community Hospital was sent.",
    actor: "AG-4",
  },
];

export function mockCommandSummary(resources: ResourcesResponse = MOCK_RESOURCES): CommandSummary {
  const hospitals = resources.hospitals ?? [];
  const bedsTotal = hospitals.reduce((s, h) => s + Number(h.capacity ?? h.beds_total ?? 0), 0);
  const bedsFree = hospitals.reduce((s, h) => s + Number(h.free_beds ?? 0), 0);

  const shelters = resources.shelters ?? [];
  const shelterTotal = shelters.reduce((s, sh) => s + Number(sh.capacity ?? 0), 0);
  const shelterOccupied = shelters.reduce((s, sh) => s + Number(sh.occupied ?? 0), 0);
  const shelterFree = Math.max(0, shelterTotal - shelterOccupied);

  const teams = resources.teams ?? [];
  const teamsReady = teams.filter((t) => t.status === "standby" || t.status === "ready").length;
  const teamsDispatched = Math.max(0, teams.length - teamsReady);

  const ambulances = resources.ambulances ?? [];
  const ambAvailable = ambulances.filter((a) => a.status === "available").length;

  return {
    hospital_beds: { free: bedsFree, total: bedsTotal },
    shelter_spaces: { free: shelterFree, total: shelterTotal },
    response_teams: { ready: teamsReady, dispatched: teamsDispatched },
    ambulances: { available: ambAvailable, total: ambulances.length },
  };
}
