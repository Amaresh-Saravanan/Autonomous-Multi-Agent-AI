"""Resource snapshot (Phase 10/15). Agents receive a plain-dict snapshot
built here from persisted tables — they never import the ORM or query the
DB directly (V1 problem #9). There is no sample data: every hospital,
shelter, team and supply comes from what an agency enters."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.resource import Ambulance, Hospital, RescueTeam, Resource, Shelter


def load_resource_snapshot(db: Session) -> dict:
    hospitals = db.scalars(select(Hospital)).all()
    shelters = db.scalars(select(Shelter)).all()
    teams = db.scalars(select(RescueTeam)).all()
    ambulances = db.scalars(select(Ambulance)).all()
    supplies_rows = db.scalars(select(Resource)).all()

    return {
        "hospitals": [
            {"id": str(h.id), "agency_id": str(h.agency_id), "name": h.name, "lat": h.latitude, "lon": h.longitude,
             "free_beds": h.beds_free, "beds_total": h.beds_total}
            for h in hospitals
        ],
        "shelters": [
            {"id": str(s.id), "agency_id": str(s.agency_id), "name": s.name, "lat": s.latitude, "lon": s.longitude,
             "capacity": s.capacity, "occupied": s.occupied}
            for s in shelters
        ],
        "teams": [
            {"id": str(t.id), "agency_id": str(t.agency_id), "name": t.name, "lat": t.latitude, "lon": t.longitude,
             "status": t.status.value,
             "assigned_incident_id": str(t.assigned_incident_id) if t.assigned_incident_id else None}
            for t in teams
        ],
        "ambulances": [
            {"id": str(a.id), "agency_id": str(a.agency_id), "name": a.name, "lat": a.latitude, "lon": a.longitude,
             "status": a.status.value, "hospital_id": str(a.hospital_id) if a.hospital_id else None,
             "assigned_incident_id": str(a.assigned_incident_id) if a.assigned_incident_id else None}
            for a in ambulances
        ],
        "supplies": _sum_supplies(supplies_rows),
    }


def _sum_supplies(rows) -> dict[str, int]:
    """Total per category across agencies (several agencies may each hold
    water or medkits; the old dict comprehension kept only the last row)."""
    totals: dict[str, int] = {}
    for r in rows:
        totals[r.category] = totals.get(r.category, 0) + r.quantity
    return totals

