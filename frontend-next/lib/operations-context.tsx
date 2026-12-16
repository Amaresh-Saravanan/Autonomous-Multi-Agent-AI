"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "./auth-context";
import {
  API_BASE,
  MOCK_MODE,
  fetchActivity,
  fetchCommandSummary,
  fetchCitizenReports,
  fetchIncidentState,
  fetchRecommendations,
  fetchResources,
  fetchSentAlerts,
  fetchSeverityGeojson,
} from "./api";
import { INC_1 } from "./mock-fixtures";
import type {
  ActivityItem,
  CitizenReport,
  CommandSummary,
  IncidentState,
  Recommendation,
  ResourcesResponse,
  SentAlert,
  WsAlertsMessage,
} from "./types";

// Shared live-data layer (plan Phase M): every console route needs the same
// WS feed / resources / incident state / citizen reports, previously all
// local to Dashboard.tsx. Extracted once so new routes are thin consumers
// instead of each re-implementing the WS connection and polling.
interface OperationsDataValue {
  resources: ResourcesResponse | null;
  commandSummary: CommandSummary | null;
  recommendations: Recommendation[];
  sentAlerts: SentAlert[];
  activityLog: ActivityItem[];
  severityGeojson: GeoJSON.FeatureCollection | null;
  incidentState: IncidentState | null;
  citizenReports: CitizenReport[];
  wsStatus: string;
  lastWsEventAt: number;
  lastWsAlert: WsAlertsMessage | null;
  ingestRecommendations: (recs: Recommendation[]) => void;
  refreshCommandFeeds: () => Promise<void>;
  onIngested: (incidentId: string) => void;
}

const OperationsDataContext = createContext<OperationsDataValue | null>(null);

export function OperationsDataProvider({ children }: { children: ReactNode }) {
  const { token, user, logout } = useAuth();
  const [resources, setResources] = useState<ResourcesResponse | null>(null);
  const [commandSummary, setCommandSummary] = useState<CommandSummary | null>(null);
  const [recsById, setRecsById] = useState<Map<string, Recommendation>>(new Map());
  const [sentAlerts, setSentAlerts] = useState<SentAlert[]>([]);
  const [activityLog, setActivityLog] = useState<ActivityItem[]>([]);
  const [severityGeojson, setSeverityGeojson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [incidentState, setIncidentState] = useState<IncidentState | null>(null);
  const [citizenReports, setCitizenReports] = useState<CitizenReport[]>([]);
  const [wsStatus, setWsStatus] = useState(MOCK_MODE ? "demo" : "connecting…");
  const [lastWsEventAt, setLastWsEventAt] = useState<number>(() => Date.now());
  const [lastWsAlert, setLastWsAlert] = useState<WsAlertsMessage | null>(null);
  const currentIncidentRef = useRef<string | null>(null);

  const ingestRecommendations = useCallback((recs: Recommendation[]) => {
    setRecsById((prev) => {
      const next = new Map(prev);
      recs.forEach((rec) => next.set(rec.rec_id, rec));
      return next;
    });
  }, []);

  // V2's alert payload carries only {incident_id, level, message} — the
  // recommendations themselves aren't inlined (see
  // docs/archive/BACKEND_V2_FRONTEND_COMPATIBILITY.md), so an alert triggers a
  // re-fetch instead of a direct merge.
  const refreshRecommendations = useCallback(async () => {
    const recs = await fetchRecommendations(token);
    ingestRecommendations(recs);
  }, [token, ingestRecommendations]);

  const refreshCommandFeeds = useCallback(async () => {
    await Promise.allSettled([
      fetchCommandSummary(token).then(setCommandSummary),
      fetchSentAlerts(token).then(setSentAlerts),
      fetchActivity(token, 50).then(setActivityLog),
    ]);
  }, [token]);

  const refreshSeverity = useCallback(
    async (incidentId: string) => {
      const geojson = await fetchSeverityGeojson(token, incidentId);
      setSeverityGeojson(geojson);
    },
    [token]
  );

  const refreshIncidentState = useCallback(
    async (incidentId: string) => {
      const state = await fetchIncidentState(token, incidentId);
      setIncidentState(state);
    },
    [token]
  );

  // Citizen reports don't wake any agent (tracker 3.3 design) so there's no
  // WS push for them -- poll instead of relying on the alerts socket.
  const refreshCitizenReports = useCallback(async () => {
    const reports = await fetchCitizenReports(token, currentIncidentRef.current ?? undefined);
    setCitizenReports(reports);
  }, [token]);

  useEffect(() => {
    if (!user || !token) return;
    const activeToken = token; // narrow once; nested closures below don't retain the guard above
    fetchResources(token).then(setResources).catch(console.error);
    // Load recommendations already pending before this page loaded — the WS
    // below only pushes *new* ones, so without this a mid-incident refresh
    // shows an empty panel until the next live event arrives.
    fetchRecommendations(token).then(ingestRecommendations).catch(console.error);
    refreshCommandFeeds().catch(console.error);
    refreshCitizenReports().catch(console.error);
    // Demo mode: one static load from fixtures, focused on the main demo
    // incident. No WebSocket, no polling, nothing simulated.
    if (MOCK_MODE) {
      currentIncidentRef.current = INC_1;
      fetchSeverityGeojson(token, INC_1).then(setSeverityGeojson).catch(console.error);
      fetchIncidentState(token, INC_1).then(setIncidentState).catch(console.error);
      return;
    }
    const citizenPoll = setInterval(() => {
      refreshCitizenReports().catch(console.error);
    }, 15000);

    let ws: WebSocket;
    let closedByUs = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    function connect() {
      // V2: /ws/alerts requires the same JWT issued at login. A browser can't
      // set an Authorization header on a WS handshake, so the token rides in the subprotocol header, not the URL, so it never
      // lands in proxy or server access logs or browser history.
      ws = new WebSocket(
        `${API_BASE.replace(/^http/, "ws")}/ws/alerts`,
        ["bearer", activeToken]
      );
      ws.onopen = () => setWsStatus("live");
      ws.onclose = (evt) => {
        if (closedByUs) return;
        // 4401 = the backend rejected our token (expired/revoked): sign out
        // instead of reconnecting forever with a dead credential.
        if (evt.code === 4401) {
          logout();
          return;
        }
        setWsStatus("reconnecting…");
        retryTimer = setTimeout(connect, 2000);
      };
      ws.onmessage = (evt) => {
        let msg: WsAlertsMessage;
        try {
          msg = JSON.parse(evt.data);
        } catch {
          return; // ignore malformed frames rather than killing the socket handler
        }
        currentIncidentRef.current = msg.incident_id;
        setLastWsAlert(msg);
        setLastWsEventAt(Date.now());
        // One failing refresh must not block the others.
        void Promise.allSettled([
          refreshRecommendations(),
          refreshCommandFeeds(),
          refreshSeverity(msg.incident_id),
          refreshIncidentState(msg.incident_id),
          refreshCitizenReports(),
        ]);
      };
    }
    connect();
    return () => {
      closedByUs = true;
      clearTimeout(retryTimer);
      ws?.close();
      clearInterval(citizenPoll);
    };
  }, [
    user,
    token,
    logout,
    ingestRecommendations,
    refreshRecommendations,
    refreshCommandFeeds,
    refreshSeverity,
    refreshIncidentState,
    refreshCitizenReports,
  ]);

  const onIngested = useCallback(
    (incidentId: string) => {
      // No recommendations yet — the agent chain hasn't run. Setting the
      // current incident now means the WS alert that arrives once it does
      // finish refreshes the right incident's severity/state immediately.
      currentIncidentRef.current = incidentId;
      refreshSeverity(incidentId);
      refreshIncidentState(incidentId);
      refreshCitizenReports();
      refreshCommandFeeds();
    },
    [refreshSeverity, refreshIncidentState, refreshCitizenReports, refreshCommandFeeds]
  );

  const value: OperationsDataValue = {
    resources,
    commandSummary,
    recommendations: [...recsById.values()],
    sentAlerts,
    activityLog,
    severityGeojson,
    incidentState,
    citizenReports,
    wsStatus,
    lastWsEventAt,
    lastWsAlert,
    ingestRecommendations,
    refreshCommandFeeds,
    onIngested,
  };

  return (
    <OperationsDataContext.Provider value={value}>{children}</OperationsDataContext.Provider>
  );
}

export function useOperationsData(): OperationsDataValue {
  const ctx = useContext(OperationsDataContext);
  if (!ctx) throw new Error("useOperationsData must be used within OperationsDataProvider");
  return ctx;
}
