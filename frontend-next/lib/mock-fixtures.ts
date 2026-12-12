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
  AlertItem,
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
  TimelineEvent,
  TrailEntry,
} from "./types";

export const INC_1 = "incident-demo-001"; // Chennai Central flood / INC-2041
export const INC_2 = "incident-demo-002"; // Adyar storm, early triage

const NOW = Date.now();
function minutesAgo(mins: number): string {
  return new Date(NOW - mins * 60_000).toISOString();
}
function epoch(iso: string): number {
  return Date.parse(iso) / 1000;
}

const APPROVED_HISTORY: Recommendation[] = [
  "Evacuate low-lying blocks in Ward 14",
  "Dispatch NDRF boat unit to Ennore creek",
  "Activate backup generator at Adyar clinic",
  "Open Pallikaranai cyclone relief center",
  "Redirect NH-48 cargo away from flooded underpass",
  "Issue coastal fishermen advisories for Chengalpattu",
  "Deploy potable water tankers to Ambattur",
  "Pre-stage ORS packs at Nagapattinam PHC",
  "Put Tiruvallur fire brigade on flood standby",
  "Verify hospital oxygen reserves in Cuddalore",
  "Notify port authority of swell surge window",
  "Publish Tamil public shelter map update",
  "Stage satellite com-kit at Tambaram hub",
].map((title, idx) => ({
  rec_id: `rec-hist-app-${idx + 1}`,
  incident_id: INC_1,
  incident_code: `INC-${2028 - idx}`,
  source_summary: "GDACS · Tamil Nadu coast",
  agent_id: idx % 2 === 0 ? "AG-4" : "AG-5",
  action: title,
  title,
  rationale: `Standard response action approved during earlier multi-agency coordination (${title.toLowerCase()}).`,
  confidence: 0.75 + ((idx % 4) * 0.04),
  severity: idx % 3 === 0 ? 0.86 : 0.74,
  status: "approved",
  created_at: minutesAgo(240 + idx * 45),
  evidence: [`evt-hist-${idx + 1}`],
  evidence_items: [
    {
      id: `evt-hist-${idx + 1}`,
      label: "Regional gauge & telemetry corroboration",
      source: idx % 2 === 0 ? "GDACS" : "Open-Meteo",
      observed_at: "Earlier today IST",
      weight: 0.8,
    },
  ],
  resources_used: "District standby pool",
  alternatives: "Monitor another 30 min; rejected due to tide timing.",
  recipients: [
    { id: "r-erode", name: "Govt. Hospital, Erode", channel: "email" },
    { id: "r-chn", name: "Chennai Hospital Network", channel: "webhook" },
  ],
  decided_by: "ops1@example.com",
  decided_at: minutesAgo(230 + idx * 45),
  reject_reason: null,
  geo: null,
  details: {},
  target_agency: "city_emergency_mgmt",
}));

const REJECTED_HISTORY: Recommendation[] = [
  {
    rec_id: "rec-hist-rej-1",
    incident_id: INC_2,
    incident_code: "INC-2032",
    source_summary: "Open-Meteo · Kancheepuram",
    agent_id: "AG-5",
    action: "Close Ennore industrial corridor for 12 h",
    title: "Close Ennore industrial corridor for 12 h",
    rationale: "Sustained wind gusts forecast at 65 km/h along coastal causeway.",
    confidence: 0.56,
    severity: 0.62,
    status: "rejected",
    created_at: minutesAgo(310),
    evidence: ["evt-ws09-001"],
    evidence_items: [
      {
        id: "evt-ws09-001",
        label: "Gust spike 65 km/h (single station)",
        source: "Open-Meteo",
        observed_at: "17:10 IST",
        weight: 0.5,
      },
    ],
    resources_used: "2 traffic patrol units",
    alternatives: "Speed restriction only.",
    recipients: [{ id: "r-ctrl", name: "District Control Room", channel: "email" }],
    decided_by: "ops1@example.com",
    decided_at: minutesAgo(298),
    reject_reason: "Single-station spike cleared on next poll; keep causeway open with speed advisory.",
    geo: null,
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-hist-rej-2",
    incident_id: INC_2,
    incident_code: "INC-2030",
    source_summary: "Citizen feed · Adyar",
    agent_id: "AG-3",
    action: "Evacuate university hostel block B",
    title: "Evacuate university hostel block B",
    rationale: "Unverified social report claimed perimeter wall crack.",
    confidence: 0.44,
    severity: 0.58,
    status: "rejected",
    created_at: minutesAgo(410),
    evidence: ["evt-citizen-003"],
    evidence_items: [
      {
        id: "evt-citizen-003",
        label: "Citizen perimeter check report",
        source: "Citizen",
        observed_at: "15:30 IST",
        weight: 0.4,
      },
    ],
    resources_used: "1 engineering inspection team",
    alternatives: "Send structural engineer first.",
    recipients: [{ id: "r-srm", name: "SRM University", channel: "email" }],
    decided_by: "admin@example.com",
    decided_at: minutesAgo(395),
    reject_reason: "Campus engineer confirmed wall intact; false alarm.",
    geo: null,
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-hist-rej-3",
    incident_id: INC_1,
    incident_code: "INC-2029",
    source_summary: "GDACS · Bay of Bengal",
    agent_id: "AG-6",
    action: "Reroute southern rail express services",
    title: "Reroute southern rail express services",
    rationale: "Estimated waterlogging near Tambaram culvert based on radar rain rate.",
    confidence: 0.61,
    severity: 0.72,
    status: "rejected",
    created_at: minutesAgo(520),
    evidence: ["evt-gdacs-2029"],
    evidence_items: [
      {
        id: "evt-gdacs-2029",
        label: "Rainfall rate 42 mm/h cell",
        source: "Open-Meteo",
        observed_at: "13:40 IST",
        weight: 0.6,
      },
    ],
    resources_used: "Rail liaison desk",
    alternatives: "Caution order 30 km/h.",
    recipients: [{ id: "r-ctrl", name: "District Control Room", channel: "email" }],
    decided_by: "ops1@example.com",
    decided_at: minutesAgo(505),
    reject_reason: "Track sensors report zero water accumulation; caution speed already active.",
    geo: null,
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-hist-rej-4",
    incident_id: INC_1,
    incident_code: "INC-2027",
    source_summary: "USGS · Offshore tremor",
    agent_id: "AG-4",
    action: "Suspend outpatient clinics across Zone 3",
    title: "Suspend outpatient clinics across Zone 3",
    rationale: "Minor M3.8 offshore tremor detected.",
    confidence: 0.49,
    severity: 0.46,
    status: "rejected",
    created_at: minutesAgo(760),
    evidence: ["evt-usgs-2027"],
    evidence_items: [
      {
        id: "evt-usgs-2027",
        label: "Magnitude 3.8, depth 38 km",
        source: "USGS",
        observed_at: "09:40 IST",
        weight: 0.5,
      },
    ],
    resources_used: "No ambulance move",
    alternatives: "Keep clinics open; standard inspection only.",
    recipients: [{ id: "r-erode", name: "Govt. Hospital, Erode", channel: "email" }],
    decided_by: "ops2@example.com",
    decided_at: minutesAgo(742),
    reject_reason: "MMI II below structural threshold; disrupting clinics causes more harm.",
    geo: null,
    details: {},
    target_agency: "city_emergency_mgmt",
  },
];

export const MOCK_RECOMMENDATIONS: Recommendation[] = [
  {
    rec_id: "rec-demo-ag3-1",
    incident_id: INC_1,
    incident_code: "INC-2041",
    source_summary: "USGS M6.1 · Bay of Bengal",
    agent_id: "AG-3",
    kind: "MEDICAL DISPATCH",
    action: "Dispatch 2 ambulances to the coastal zone",
    title: "Dispatch 2 ambulances and open the SRM Hospital annex",
    summary:
      "Shallow M6.1 quake (24 km) confirmed by two feeds 118 km off Chennai. Two ambulances and one hospital annex are inside the 150 km response range.",
    rationale:
      "A shallow M6.1 quake (24 km) was confirmed by two independent feeds 118 km from Chennai's coast. Two ambulances and one hospital annex are inside the 150 km response range, and no higher-priority incident is using them.",
    confidence: 0.82,
    severity: 0.86,
    status: "pending",
    created_at: minutesAgo(2),
    evidence: ["Magnitude 6.1, depth 24 km", "Orange alert, coastal population 1.2 M", "Wind 14 km/h, no storm overlap"],
    evidenceItems: [
      { id: "evt-usgs-2041", label: "Magnitude 6.1, depth 24 km" },
      { id: "evt-gdacs-2041", label: "Orange alert, coastal population 1.2 M" },
      { id: "evt-meteo-2041", label: "Wind 14 km/h, no storm overlap" },
    ],
    evidence_items: [
      {
        id: "evt-usgs-2041",
        label: "Magnitude 6.1, depth 24 km",
        source: "USGS",
        observed_at: "22:19 IST",
        weight: 0.9,
      },
      {
        id: "evt-gdacs-2041",
        label: "Orange alert, coastal population 1.2 M",
        source: "GDACS",
        observed_at: "22:24 IST",
        weight: 0.7,
      },
      {
        id: "evt-meteo-2041",
        label: "Wind 14 km/h, no storm overlap",
        source: "Open-Meteo",
        observed_at: "Chennai",
        weight: 0.3,
      },
    ],
    resources_used: "2 ambulances · 1 hospital annex",
    alternatives: "Wait for aftershock data. Rejected, delay of about 20 min.",
    recipients: [
      { id: "r-erode", name: "Govt. Hospital, Erode", channel: "email" },
      { id: "r-srm", name: "SRM University", channel: "email" },
      { id: "r-chn", name: "Chennai Hospital Network", channel: "webhook" },
    ],
    decided_by: null,
    decided_at: null,
    reject_reason: null,
    geo: { type: "Point", coordinates: [80.268, 13.078] },
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-inc2039",
    incident_id: "INC-2039",
    incident_code: "INC-2039",
    source_summary: "GDACS Red alert · Cyclone",
    agent_id: "AG-8",
    kind: "SITUATION ESCALATION",
    action: "No resources in region: escalate to national desk",
    title: "No resources in region: escalate to national desk",
    summary:
      "GDACS Red cyclone alert with zero registered state resources inside the strike corridor. Escalate to national desk.",
    rationale:
      "GDACS Red alert for offshore tropical cyclone with zero state assets registered inside the strike corridor. Escalate coordination request to the national emergency desk.",
    confidence: 0.91,
    severity: 0.91,
    status: "pending",
    created_at: minutesAgo(19),
    evidence: ["Red tropical cyclone alert, 145 km/h winds", "Rapid pressure drop to 968 hPa"],
    evidenceItems: [
      { id: "evt-gdacs-2039", label: "Red cyclone alert (145 km/h)" },
      { id: "evt-meteo-2039", label: "Pressure drop 968 hPa" },
    ],
    evidence_items: [
      {
        id: "evt-gdacs-2039",
        label: "Red tropical cyclone alert, 145 km/h winds",
        source: "GDACS",
        observed_at: "22:02 IST",
        weight: 0.95,
      },
      {
        id: "evt-meteo-2039",
        label: "Rapid pressure drop to 968 hPa",
        source: "Open-Meteo",
        observed_at: "Offshore buoy",
        weight: 0.82,
      },
    ],
    resources_used: "National NDRF desk escalation",
    alternatives: "Wait for landfall projection update (1 h delay).",
    recipients: [
      { id: "r-ndrf", name: "National Emergency Desk", channel: "webhook" },
      { id: "r-ctrl", name: "District Control Room", channel: "email" },
    ],
    decided_by: null,
    decided_at: null,
    reject_reason: null,
    geo: null,
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-inc2036",
    incident_id: "INC-2036",
    incident_code: "INC-2036",
    source_summary: "Open-Meteo 96 mm · Mumbai",
    agent_id: "AG-5",
    kind: "ALLOCATE RESOURCES",
    action: "Pre-position pumps at Andheri low-lying wards",
    title: "Pre-position pumps at Andheri low-lying wards",
    summary:
      "96 mm rainfall over 24 h coincides with high tide across Zone K-West. Pre-positioning dewatering pumps reduces subway flooding risk.",
    rationale:
      "96 mm rainfall over 24 hours coinciding with high tide locks storm drains across Zone K-West. Pre-positioning mobile dewatering pumps cuts subway closure risk.",
    confidence: 0.74,
    severity: 0.76,
    status: "pending",
    created_at: minutesAgo(41),
    evidence: ["96 mm accumulated rainfall in 24 h"],
    evidenceItems: [{ id: "evt-meteo-2036", label: "96 mm rain in 24 h" }],
    evidence_items: [
      {
        id: "evt-meteo-2036",
        label: "96 mm accumulated rainfall in 24 h",
        source: "Open-Meteo",
        observed_at: "Mumbai · 21:40 IST",
        weight: 0.85,
      },
    ],
    resources_used: "4 mobile pumps · 1 municipal engineering team",
    alternatives: "Wait until subway sensors trip 0.3 m water level.",
    recipients: [
      { id: "r-bmc", name: "Municipal Ward Control", channel: "email" },
      { id: "r-trf", name: "Traffic Operations Desk", channel: "webhook" },
    ],
    decided_by: null,
    decided_at: null,
    reject_reason: null,
    geo: null,
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-inc2033",
    incident_id: "INC-2033",
    incident_code: "INC-2033",
    source_summary: "Open-Meteo 41 °C · Erode",
    agent_id: "AG-4",
    kind: "MEDICAL COORDINATION",
    action: "Issue heat advisory to schools and campuses",
    title: "Issue heat advisory to schools and campuses",
    summary:
      "Heat index stayed above 41 °C for three hours across Erode district. Halt afternoon athletics and open cooling stations.",
    rationale:
      "Heat index exceeded 41 °C for three consecutive hours across Erode district. Recommend halting afternoon outdoor athletics and opening cooling stations.",
    confidence: 0.68,
    severity: 0.55,
    status: "pending",
    created_at: minutesAgo(120),
    evidence: ["Heat index 41.8 °C peak, humidity 48%"],
    evidenceItems: [{ id: "evt-meteo-2033", label: "Heat index 41.8 °C peak" }],
    evidence_items: [
      {
        id: "evt-meteo-2033",
        label: "Heat index 41.8 °C peak, humidity 48%",
        source: "Open-Meteo",
        observed_at: "Erode · 20:20 IST",
        weight: 0.78,
      },
    ],
    resources_used: "Public health bulletin · 6 cooling stations",
    alternatives: "Automated afternoon SMS reminder only.",
    recipients: [
      { id: "r-srm", name: "SRM University", channel: "email" },
      { id: "r-erode", name: "Govt. Hospital, Erode", channel: "email" },
    ],
    decided_by: null,
    decided_at: null,
    reject_reason: null,
    geo: null,
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-ag5-1",
    incident_id: INC_1,
    incident_code: "INC-2031",
    source_summary: "Water gauge WL-042 · Chennai",
    agent_id: "AG-5",
    kind: "ALLOCATE RESOURCES",
    action: "Allocate 200 shelter beds at Chennai Central",
    title: "Allocate 200 shelter beds and standby ambulances",
    summary:
      "Flood crest reaching Mount Road; allocate 2 ambulances and 200 shelter beds to Chennai Central.",
    rationale:
      "Allocating 2 ambulances and 200 shelter beds to the affected zone as flood crest reaches Mount Road.",
    confidence: 0.83,
    severity: 0.78,
    status: "pending",
    created_at: minutesAgo(165),
    evidence: ["Water level 2.8 m (+1.4 m over threshold)"],
    evidenceItems: [{ id: "evt-wl042-015", label: "Water gauge WL-042 (2.8 m)" }],
    evidence_items: [
      {
        id: "evt-wl042-015",
        label: "Water level 2.8 m (+1.4 m over threshold)",
        source: "Open-Meteo",
        observed_at: "19:35 IST",
        weight: 0.86,
      },
    ],
    resources_used: "2 ambulances · 200 shelter beds",
    alternatives: "Stagger shelter activation by 60 min.",
    recipients: [
      { id: "r-chn", name: "Chennai Hospital Network", channel: "webhook" },
      { id: "r-ctrl", name: "District Control Room", channel: "email" },
    ],
    decided_by: null,
    decided_at: null,
    reject_reason: null,
    geo: { type: "Point", coordinates: [80.272, 13.075] },
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-ag1-1",
    incident_id: INC_1,
    incident_code: "INC-2038",
    source_summary: "Sensor WL-042 · Chennai",
    agent_id: "AG-1",
    kind: "EVENT CLASSIFICATION",
    action: "Classify flood incident and activate command desk",
    title: "Classify flood incident and activate command desk",
    summary: "Water level sensor WL-042 reading 2.8m, 1.4m above flood threshold.",
    rationale:
      "Water level sensor WL-042 reading 2.8m, 1.4m above flood threshold. Classified as FLOOD; severity trending up.",
    confidence: 0.91,
    severity: 0.88,
    status: "approved",
    created_at: minutesAgo(48),
    evidence: ["evt-wl042-014", "evt-wl042-015"],
    evidenceItems: [
      { id: "evt-wl042-014", label: "Sensor WL-042 (2.8 m)" },
      { id: "evt-wl042-015", label: "Threshold breach +1.4 m" },
    ],
    resources_used: "Command desk activation",
    alternatives: "Monitor another 15 min cycle.",
    recipients: [{ id: "r-ctrl", name: "District Control Room", channel: "email" }],
    decided_by: "ops1@example.com",
    decided_at: minutesAgo(47),
    geo: { type: "Point", coordinates: [80.2707, 13.0827] },
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-ag2-1",
    incident_id: INC_1,
    incident_code: "INC-2037",
    source_summary: "Satellite pass 114 · Chennai",
    agent_id: "AG-2",
    kind: "DAMAGE ASSESSMENT",
    action: "Run structural damage assessment across 3 blocks",
    title: "Run structural damage assessment across 3 blocks",
    summary: "Satellite pass 114 shows standing water across 3 city blocks (~120 structures).",
    rationale:
      "Satellite pass 114 shows standing water across 3 city blocks; an estimated 120 structures affected.",
    confidence: 0.78,
    severity: 0.82,
    status: "approved",
    created_at: minutesAgo(42),
    evidence: ["evt-sat-114-07"],
    evidenceItems: [{ id: "evt-sat-114-07", label: "Satellite pass 114" }],
    resources_used: "2 assessment officers",
    alternatives: "Wait for daytime drone flyover.",
    recipients: [{ id: "r-ctrl", name: "District Control Room", channel: "email" }],
    decided_by: "ops1@example.com",
    decided_at: minutesAgo(41),
    geo: { type: "Point", coordinates: [80.269, 13.081] },
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-ag4-1",
    incident_id: INC_1,
    incident_code: "INC-2035",
    source_summary: "Citizen + Satellite · Chennai",
    agent_id: "AG-4",
    kind: "MEDICAL COORDINATION",
    action: "Place City General Hospital on flood standby",
    title: "Place City General Hospital on flood standby",
    summary: "City General Hospital (12 free beds) placed on standby for flood intake.",
    rationale:
      "Elevated risk of waterborne injury in the affected zone. City General Hospital (12 free beds) placed on standby.",
    confidence: 0.8,
    severity: 0.7,
    status: "approved",
    created_at: minutesAgo(36),
    evidence: ["evt-sat-114-07", "evt-citizen-001"],
    evidenceItems: [
      { id: "evt-sat-114-07", label: "Satellite pass 114" },
      { id: "evt-citizen-001", label: "Citizen injury report" },
    ],
    resources_used: "12 standby beds",
    alternatives: "Divert trauma intake to Adyar Community Hospital.",
    recipients: [{ id: "r-erode", name: "Govt. Hospital, Erode", channel: "email" }],
    decided_by: "ops1@example.com",
    decided_at: minutesAgo(35),
    geo: { type: "Point", coordinates: [80.265, 13.07] },
    details: {},
    target_agency: "city_emergency_mgmt",
  },
  {
    rec_id: "rec-demo-ag6-1",
    incident_id: INC_1,
    incident_code: "INC-2034",
    source_summary: "Route sensor · Anna Salai",
    agent_id: "AG-6",
    kind: "ROUTE OPTIMISATION",
    action: "Reroute emergency vehicles via Anna Salai bypass",
    title: "Reroute emergency vehicles via Anna Salai bypass",
    summary: "Main Road blocked by flood water; routing teams via Anna Salai bypass.",
    rationale: "Main Road blocked by flood water; rerouting via the Anna Salai bypass.",
    confidence: 0.76,
    severity: 0.75,
    status: "approved",
    created_at: minutesAgo(30),
    evidence: ["evt-wl042-015"],
    evidenceItems: [{ id: "evt-wl042-015", label: "Route sensor blockage" }],
    resources_used: "Route corridor override",
    alternatives: "Keep Main Road open for high-clearance vehicles.",
    recipients: [{ id: "r-chn", name: "Chennai Hospital Network", channel: "webhook" }],
    decided_by: "ops1@example.com",
    decided_at: minutesAgo(29),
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
    rec_id: "rec-demo-ag6-2",
    incident_id: INC_2,
    incident_code: "INC-2030",
    source_summary: "Adyar bridge · Weather",
    agent_id: "AG-6",
    kind: "ROUTE MONITORING",
    action: "Keep Adyar bridge approach open on watch",
    title: "Keep Adyar bridge approach open on watch",
    summary: "Adyar bridge approach clear; no rerouting needed yet.",
    rationale: "Adyar bridge approach clear; no rerouting needed yet.",
    confidence: 0.6,
    severity: 0.22,
    status: "approved",
    decided_by: "ops2@example.com",
    decided_at: minutesAgo(88),
    created_at: minutesAgo(90),
    evidence: ["evt-citizen-002"],
    evidenceItems: [{ id: "evt-citizen-002", label: "Citizen wind report" }],
    resources_used: "1 traffic patrol unit",
    alternatives: "Pre-emptive lane closure.",
    recipients: [{ id: "r-ctrl", name: "District Control Room", channel: "email" }],
    geo: { type: "Point", coordinates: [80.254, 13.003] },
    details: {
      route_line: [
        [80.2565, 13.0012],
        [80.254, 13.003],
      ],
      blocked: false,
    },
    target_agency: "city_emergency_mgmt",
  },
  ...APPROVED_HISTORY,
  ...REJECTED_HISTORY,
];

export const MOCK_RECOMMENDATION_TRAILS: Record<string, TrailEntry[]> = {
  "rec-demo-ag3-1": [
    { id: "t1", time: "22:19", label: "Detection agent flagged" },
    { id: "t2", time: "22:20", label: "Risk agent scored 0.86" },
    { id: "t3", time: "22:21", label: "Resource agent proposed" },
  ],
  "rec-demo-inc2039": [
    { id: "t1", time: "22:00", label: "GDACS cyclone feed ingested" },
    { id: "t2", time: "22:01", label: "Risk agent scored 0.91" },
    { id: "t3", time: "22:02", label: "Escalation desk proposed" },
  ],
  "rec-demo-inc2036": [
    { id: "t1", time: "21:38", label: "Open-Meteo rain gauge triggered" },
    { id: "t2", time: "21:39", label: "Risk agent scored 0.76" },
    { id: "t3", time: "21:40", label: "Pump placement proposed" },
  ],
  "rec-demo-inc2033": [
    { id: "t1", time: "20:18", label: "Heat threshold exceeded 41 °C" },
    { id: "t2", time: "20:19", label: "Medical agent scored 0.55" },
    { id: "t3", time: "20:20", label: "Campus advisory proposed" },
  ],
};

export function mockTrailForRec(rec: Recommendation): TrailEntry[] {
  const base = MOCK_RECOMMENDATION_TRAILS[rec.rec_id] ?? [
    { id: "t1", time: "21:50", label: "Detection agent flagged" },
    { id: "t2", time: "21:51", label: `Risk agent scored ${rec.severity.toFixed(2)}` },
    { id: "t3", time: "21:52", label: `${rec.agent_id} proposed` },
  ];
  if (rec.status === "approved") {
    return [
      ...base,
      { id: "t-dec", time: "Decided", label: `Approved by ${rec.decided_by ?? "operator"}` },
    ];
  }
  if (rec.status === "rejected") {
    return [
      ...base,
      { id: "t-dec", time: "Decided", label: `Rejected by ${rec.decided_by ?? "operator"}` },
    ];
  }
  return base;
}

export const MOCK_ALERTS: AlertItem[] = [
  {
    id: "alert-2041",
    severity: "critical",
    severity_score: 0.9,
    hazard: "Earthquake",
    title: "M6.1 earthquake, Bay of Bengal",
    source: "USGS",
    location: "118 km from Chennai",
    context: "3 resources in range",
    created_at: minutesAgo(2),
    acknowledged_by: null,
    acknowledged_at: null,
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_1,
    incident_code: "INC-2041",
    incident_event_count: 14,
    recommendation_id: "rec-demo-ag3-1",
    recommendation_status: "Awaiting approval",
    channel_summaries: [
      { channel: "console", label: "Console ✓", status: "ok" },
      { channel: "email", label: "Email 2/3", status: "retrying" },
      { channel: "webhook", label: "Webhook failed", status: "failed" },
    ],
    deliveries: [
      {
        id: "del-2041-1",
        recipient: "Govt. Hospital, Erode",
        channel: "Email",
        status: "delivered",
        status_label: "Delivered",
      },
      {
        id: "del-2041-2",
        recipient: "SRM University",
        channel: "Email",
        status: "delivered",
        status_label: "Delivered",
      },
      {
        id: "del-2041-3",
        recipient: "District Control Room",
        channel: "Email",
        status: "retrying",
        status_label: "Retrying (2/3)",
        attempts: 2,
        max_attempts: 3,
      },
      {
        id: "del-2041-4",
        recipient: "Chennai Hospital Network",
        channel: "Webhook",
        status: "failed",
        status_label: "Failed · 502",
        status_code: 502,
      },
    ],
  },
  {
    id: "alert-2039",
    severity: "critical",
    severity_score: 0.91,
    hazard: "Cyclone",
    title: "Tropical cyclone, Red alert",
    source: "GDACS",
    location: "Philippines",
    context: "no registered resources in region",
    created_at: minutesAgo(19),
    acknowledged_by: null,
    acknowledged_at: null,
    target_agency: "national_ndrf",
    agency_name: "National Emergency Desk",
    incident_id: "INC-2039",
    incident_code: "INC-2039",
    incident_event_count: 8,
    recommendation_id: "rec-demo-inc2039",
    recommendation_status: "Awaiting approval",
    channel_summaries: [
      { channel: "console", label: "Console ✓", status: "ok" },
      { channel: "email", label: "Email 1/1", status: "ok" },
      { channel: "webhook", label: "Webhook ✓", status: "ok" },
    ],
    deliveries: [
      {
        id: "del-2039-1",
        recipient: "National Emergency Desk",
        channel: "Email",
        status: "delivered",
        status_label: "Delivered",
      },
      {
        id: "del-2039-2",
        recipient: "Coastal Telemetry Bridge",
        channel: "Webhook",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2036",
    severity: "high",
    severity_score: 0.76,
    hazard: "Flood",
    title: "Heavy rainfall, 96 mm in 24 h",
    source: "Open-Meteo",
    location: "Mumbai",
    context: "",
    created_at: minutesAgo(41),
    acknowledged_by: null,
    acknowledged_at: null,
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: "INC-2036",
    incident_code: "INC-2036",
    incident_event_count: 6,
    recommendation_id: "rec-demo-inc2036",
    recommendation_status: "Awaiting approval",
    channel_summaries: [
      { channel: "console", label: "Console ✓", status: "ok" },
      { channel: "email", label: "Email 2/2", status: "ok" },
    ],
    deliveries: [
      {
        id: "del-2036-1",
        recipient: "Mumbai Ward Control",
        channel: "Email",
        status: "delivered",
        status_label: "Delivered",
      },
      {
        id: "del-2036-2",
        recipient: "District Control Room",
        channel: "Email",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2033",
    severity: "medium",
    severity_score: 0.55,
    hazard: "Heat",
    title: "Heat index above 41 °C",
    source: "Open-Meteo",
    location: "Erode",
    context: "",
    created_at: minutesAgo(120),
    acknowledged_by: "R. Kumar",
    acknowledged_at: minutesAgo(105),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: "INC-2033",
    incident_code: "INC-2033",
    incident_event_count: 4,
    recommendation_id: "rec-demo-inc2033",
    recommendation_status: "Awaiting approval",
    channel_summaries: [{ channel: "console", label: "Console ✓", status: "ok" }],
    deliveries: [
      {
        id: "del-2033-1",
        recipient: "Erode Health Console",
        channel: "Console",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2031",
    severity: "critical",
    severity_score: 0.88,
    hazard: "Flood",
    title: "Gauge WL-042 exceeded 2.8 m flood mark",
    source: "IoT Sensor",
    location: "Chennai Central",
    context: "water level rising +0.18 m/h",
    created_at: minutesAgo(180),
    acknowledged_by: "M. Devi",
    acknowledged_at: minutesAgo(172),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_1,
    incident_code: "INC-2031",
    incident_event_count: 14,
    recommendation_id: "rec-demo-ag5-1",
    recommendation_status: "Awaiting approval",
    channel_summaries: [
      { channel: "console", label: "Console ✓", status: "ok" },
      { channel: "email", label: "Email 2/2", status: "ok" },
    ],
    deliveries: [
      {
        id: "del-2031-1",
        recipient: "City General Hospital",
        channel: "Email",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2028",
    severity: "high",
    severity_score: 0.78,
    hazard: "Flood",
    title: "Anna Salai culvert approach submerged",
    source: "IoT Sensor",
    location: "Chennai",
    context: "reroute advisory active",
    created_at: minutesAgo(260),
    acknowledged_by: "A. Nair",
    acknowledged_at: minutesAgo(245),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_1,
    incident_code: "INC-2028",
    incident_event_count: 9,
    recommendation_id: "rec-demo-ag6-1",
    recommendation_status: "Approved",
    channel_summaries: [
      { channel: "console", label: "Console ✓", status: "ok" },
      { channel: "webhook", label: "Webhook ✓", status: "ok" },
    ],
    deliveries: [
      {
        id: "del-2028-1",
        recipient: "Traffic Control Webhook",
        channel: "Webhook",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2026",
    severity: "high",
    severity_score: 0.74,
    hazard: "Flood",
    title: "Ennore creek tidal gate approaching threshold",
    source: "Open-Meteo",
    location: "Ennore",
    context: "high tide at 23:30 IST",
    created_at: minutesAgo(340),
    acknowledged_by: "R. Kumar",
    acknowledged_at: minutesAgo(325),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_1,
    incident_code: "INC-2026",
    incident_event_count: 5,
    recommendation_id: null,
    recommendation_status: null,
    channel_summaries: [{ channel: "console", label: "Console ✓", status: "ok" }],
    deliveries: [
      {
        id: "del-2026-1",
        recipient: "District Control Room",
        channel: "Console",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2025",
    severity: "high",
    severity_score: 0.72,
    hazard: "Cyclone",
    title: "Gale warning for coastal fishing zone 4",
    source: "GDACS",
    location: "Nagapattinam",
    context: "harbour shelter advisory issued",
    created_at: minutesAgo(420),
    acknowledged_by: "K. Selvam",
    acknowledged_at: minutesAgo(400),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_2,
    incident_code: "INC-2025",
    incident_event_count: 4,
    recommendation_id: null,
    recommendation_status: null,
    channel_summaries: [
      { channel: "console", label: "Console ✓", status: "ok" },
      { channel: "email", label: "Email 1/1", status: "ok" },
    ],
    deliveries: [
      {
        id: "del-2025-1",
        recipient: "Port Control",
        channel: "Email",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2024",
    severity: "medium",
    severity_score: 0.56,
    hazard: "Flood",
    title: "Chembarambakkam inflow crossed 3,200 cusecs",
    source: "IoT Sensor",
    location: "Tiruvallur",
    context: "spillway watch enabled",
    created_at: minutesAgo(510),
    acknowledged_by: "M. Devi",
    acknowledged_at: minutesAgo(495),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_1,
    incident_code: "INC-2024",
    incident_event_count: 3,
    recommendation_id: null,
    recommendation_status: null,
    channel_summaries: [{ channel: "console", label: "Console ✓", status: "ok" }],
    deliveries: [
      {
        id: "del-2024-1",
        recipient: "Irrigation Desk",
        channel: "Console",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2022",
    severity: "medium",
    severity_score: 0.52,
    hazard: "Earthquake",
    title: "M4.3 aftershock reported off Andaman ridge",
    source: "USGS",
    location: "Andaman Sea",
    context: "no tsunami threat",
    created_at: minutesAgo(620),
    acknowledged_by: "A. Nair",
    acknowledged_at: minutesAgo(608),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_2,
    incident_code: "INC-2022",
    incident_event_count: 2,
    recommendation_id: null,
    recommendation_status: null,
    channel_summaries: [{ channel: "console", label: "Console ✓", status: "ok" }],
    deliveries: [
      {
        id: "del-2022-1",
        recipient: "Seismic Desk",
        channel: "Console",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2020",
    severity: "low",
    severity_score: 0.35,
    hazard: "Heat",
    title: "Afternoon UV & heat advisory active",
    source: "Open-Meteo",
    location: "Vellore",
    context: "ambient 38.6 °C",
    created_at: minutesAgo(780),
    acknowledged_by: "R. Kumar",
    acknowledged_at: minutesAgo(760),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_2,
    incident_code: "INC-2020",
    incident_event_count: 2,
    recommendation_id: null,
    recommendation_status: null,
    channel_summaries: [{ channel: "console", label: "Console ✓", status: "ok" }],
    deliveries: [
      {
        id: "del-2020-1",
        recipient: "SRM University",
        channel: "Console",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2018",
    severity: "low",
    severity_score: 0.3,
    hazard: "Cyclone",
    title: "Squall watch cleared near Pulicat lake",
    source: "Open-Meteo",
    location: "Pulicat",
    context: "winds below 30 km/h",
    created_at: minutesAgo(920),
    acknowledged_by: "K. Selvam",
    acknowledged_at: minutesAgo(905),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_2,
    incident_code: "INC-2018",
    incident_event_count: 1,
    recommendation_id: null,
    recommendation_status: null,
    channel_summaries: [{ channel: "console", label: "Console ✓", status: "ok" }],
    deliveries: [
      {
        id: "del-2018-1",
        recipient: "Coastal Guard Post",
        channel: "Console",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-2012",
    severity: "high",
    severity_score: 0.74,
    hazard: "Flood",
    title: "Adyar basin rainfall watch (3 days ago)",
    source: "Open-Meteo",
    location: "Adyar",
    context: "archived flood watch",
    created_at: minutesAgo(60 * 24 * 3),
    acknowledged_by: "M. Devi",
    acknowledged_at: minutesAgo(60 * 24 * 3 - 15),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_2,
    incident_code: "INC-2012",
    incident_event_count: 3,
    recommendation_id: null,
    recommendation_status: null,
    channel_summaries: [{ channel: "console", label: "Console ✓", status: "ok" }],
    deliveries: [
      {
        id: "del-2012-1",
        recipient: "District Control Room",
        channel: "Console",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
  },
  {
    id: "alert-1998",
    severity: "medium",
    severity_score: 0.5,
    hazard: "Earthquake",
    title: "M4.9 tremor recorded near Nicobar Islands",
    source: "USGS",
    location: "Nicobar Ridge",
    context: "resolved multi-agency drill",
    created_at: minutesAgo(60 * 24 * 12),
    acknowledged_by: "A. Nair",
    acknowledged_at: minutesAgo(60 * 24 * 12 - 20),
    target_agency: "city_emergency_mgmt",
    agency_name: "City Emergency Management",
    incident_id: INC_1,
    incident_code: "INC-1998",
    incident_event_count: 5,
    recommendation_id: null,
    recommendation_status: null,
    channel_summaries: [{ channel: "console", label: "Console ✓", status: "ok" }],
    deliveries: [
      {
        id: "del-1998-1",
        recipient: "District Control Room",
        channel: "Console",
        status: "delivered",
        status_label: "Delivered",
      },
    ],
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
    last_ts: epoch(minutesAgo(2)),
    count: 14,
    state: "Tamil Nadu",
    district: "Chennai Central",
    severity: 0.88,
    status: "ACTIVE",
  },
  {
    incident_id: INC_2,
    lat: 13.0012,
    lon: 80.2565,
    last_ts: epoch(minutesAgo(90)),
    count: 3,
    state: "Tamil Nadu",
    district: "Adyar",
    severity: 0.22,
    status: "ASSESSING",
  },
  {
    incident_id: "INC-2039",
    lat: 13.4,
    lon: 123.5,
    last_ts: epoch(minutesAgo(19)),
    count: 8,
    state: "Offshore",
    district: "Bay / Cyclone Track",
    severity: 0.91,
    status: "ASSESSING",
  },
  {
    incident_id: "INC-2036",
    lat: 19.1136,
    lon: 72.8697,
    last_ts: epoch(minutesAgo(41)),
    count: 6,
    state: "Maharashtra",
    district: "Mumbai Andheri",
    severity: 0.76,
    status: "ACTIVE",
  },
  {
    incident_id: "INC-2033",
    lat: 11.341,
    lon: 77.7172,
    last_ts: epoch(minutesAgo(120)),
    count: 4,
    state: "Tamil Nadu",
    district: "Erode",
    severity: 0.55,
    status: "ASSESSING",
  },
];

// Event timeline for the /map replay, the incident detail feed and the
// "Events in the last 6h" count. Built from the incidents themselves so the
// two never disagree: each incident gets a few events ending at its last_ts,
// spread back through the window, with one weather reading per incident.
const TIMELINE_SOURCES = ["iot", "iot", "citizen", "satellite"] as const;
const DEMO_WEATHER: Record<string, NonNullable<TimelineEvent["weather"]>> = {
  [INC_1]: { location: "Chennai Central", temp_c: 27.4, humidity_pct: 94, wind_speed_kmh: 38, alert: "Heavy rain, flooding likely" },
  [INC_2]: { location: "Adyar", temp_c: 28.1, humidity_pct: 88, wind_speed_kmh: 24 },
  "INC-2036": { location: "Mumbai Andheri", temp_c: 29.0, humidity_pct: 90, wind_speed_kmh: 22, alert: "Heavy rainfall, 96 mm in 24 h" },
  "INC-2033": { location: "Erode", temp_c: 39.8, humidity_pct: 41, wind_speed_kmh: 9, alert: "Heat index above 41 °C" },
};

export function mockTimeline(incidents: IncidentSummary[] = MOCK_INCIDENTS, hours = 6): TimelineEvent[] {
  const now = Date.now();
  const since = now - hours * 3_600_000;
  const events: TimelineEvent[] = [];
  incidents.forEach((inc, n) => {
    const lastMs = Math.min(inc.last_ts * 1000, now);
    const total = Math.max(1, Math.min(inc.count, 8));
    for (let i = 0; i < total; i += 1) {
      const ms = lastMs - i * 23 * 60_000 - n * 3 * 60_000;
      if (ms < since) break;
      const weather = i === 1 ? DEMO_WEATHER[inc.incident_id] : undefined;
      // Small fixed offsets so pins sit around the incident, not on top of it.
      const dLat = (((i * 37 + n * 11) % 9) - 4) * 0.004;
      const dLon = (((i * 53 + n * 7) % 9) - 4) * 0.004;
      events.push({
        id: `evt-demo-${inc.incident_id}-${i}`,
        incident_id: inc.incident_id,
        source_type: weather ? "weather" : TIMELINE_SOURCES[(i + n) % TIMELINE_SOURCES.length],
        received_at: new Date(ms).toISOString(),
        latitude: inc.lat == null ? null : inc.lat + dLat,
        longitude: inc.lon == null ? null : inc.lon + dLon,
        ...(weather ? { weather } : {}),
      });
    }
  });
  return events.sort((a, b) => a.received_at.localeCompare(b.received_at));
}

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

export const MOCK_SENT_ALERTS: SentAlert[] = [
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
