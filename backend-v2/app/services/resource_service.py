"""Resource snapshot + dev seed (Phase 10/15). Agents receive a plain-dict
snapshot built here from persisted tables — they never import the ORM or
query the DB directly (V1 problem #9). `seed_dev_resources` is a clearly
marked development seed, not a production data path (the synthetic V1
numbers survive only as documented fixtures, per the migration analysis'
DISCARD list)."""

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


def seed_dev_resources(db: Session, agency_id) -> None:
    """ponytail: hardcoded synthetic coordinates, same as V1's resources.py.
    Fine for a dev/demo seed; never called from production startup paths."""
    coastal = Hospital(name="Coastal General", agency_id=agency_id, latitude=13.05, longitude=80.28,
                       beds_total=120, beds_free=8, ambulances_total=2, ambulances_free=2)
    city = Hospital(name="City General", agency_id=agency_id, latitude=13.09, longitude=80.25,
                    beds_total=200, beds_free=45, ambulances_total=2, ambulances_free=2)
    db.add_all([coastal, city])
    db.flush()
    db.add_all([
        Ambulance(name="AMB-C1", agency_id=agency_id, hospital_id=coastal.id, latitude=13.05, longitude=80.28),
        Ambulance(name="AMB-C2", agency_id=agency_id, hospital_id=coastal.id, latitude=13.05, longitude=80.28),
        Ambulance(name="AMB-G1", agency_id=agency_id, hospital_id=city.id, latitude=13.09, longitude=80.25),
        Ambulance(name="AMB-G2", agency_id=agency_id, hospital_id=city.id, latitude=13.09, longitude=80.25),
        Shelter(name="Community Hall A", agency_id=agency_id, latitude=13.07, longitude=80.26, capacity=300, occupied=300),
        Shelter(name="School Ground B", agency_id=agency_id, latitude=13.04, longitude=80.29, capacity=500, occupied=120),
        RescueTeam(name="Rescue Team Alpha", agency_id=agency_id, latitude=13.06, longitude=80.27),
        RescueTeam(name="Rescue Team Bravo", agency_id=agency_id, latitude=13.10, longitude=80.24),
        Resource(name="Food units", category="food_units", agency_id=agency_id, quantity=5000, unit="unit"),
        Resource(name="Water", category="water_liters", agency_id=agency_id, quantity=20000, unit="liters"),
        Resource(name="Blankets", category="blankets", agency_id=agency_id, quantity=1500, unit="unit"),
    ])
    db.commit()
