import type { CommandSummary, ResourcesResponse } from "./types";

// Totals for the command tiles, worked out from the live resources list when
// the backend summary has not arrived yet.
export function summarizeResources(resources: ResourcesResponse): CommandSummary {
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
