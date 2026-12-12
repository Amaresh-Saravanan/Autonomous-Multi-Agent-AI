"""Plain-language descriptions of events and incidents for the console:
where an event came from, what hazard it signals, where it is, and a
one-line source summary ("USGS M6.1 · Bay of Bengal"). Read-only; built
from what ingestion stored, never invented."""

import re
import uuid
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.geo import distance_km
from app.incidents.service import incident_code
from app.models.incident import Event, Incident

SOURCES = ("usgs", "gdacs", "open_meteo", "device", "citizen")

_SOURCE_NAMES = {
    "usgs": "USGS", "gdacs": "GDACS", "open_meteo": "Open-Meteo", "device": "Sensor", "citizen": "Citizen report",
}
_GDACS_TYPES = {
    "EQ": "earthquake", "TC": "cyclone", "FL": "flood", "DR": "drought",
    "VO": "volcano", "WF": "wildfire", "TS": "tsunami",
}
_METRIC_HAZARDS = {
    "water_level": "flood", "river_level": "flood", "rainfall": "flood", "rain": "flood",
    "magnitude": "earthquake", "seismic": "earthquake",
    "temperature": "heat", "wind_speed": "storm",
}
_CITIZEN_KEYWORDS = (
    ("flood", "flood"), ("water", "flood"), ("cyclone", "cyclone"), ("storm", "storm"), ("wind", "storm"),
    ("quake", "earthquake"), ("tremor", "earthquake"), ("fire", "wildfire"), ("heat", "heat"),
)
# ponytail: fixed thresholds for naming a weather reading's hazard. Upgrade
# to per-region climatology once readings feed a real forecast model.
HEAT_C = 40.0
STORM_WIND_KMH = 62.0
FLOOD_DISCHARGE_M3S = 1000.0


def origin_of(event: Event) -> str:
    """Stored origin; for events ingested before origin was recorded, the
    pollers' distinctive payloads still identify them."""
    payload = event.payload or {}
    if payload.get("origin") in SOURCES:
        return payload["origin"]
    if event.source_type == "citizen":
        return "citizen"
    if event.source_type == "iot" and payload.get("metric") == "magnitude":
        return "usgs"
    if event.source_type == "weather" and str(payload.get("alert") or "").startswith("GDACS"):
        return "gdacs"
    if event.source_type == "weather" and str(payload.get("alert") or "").startswith("river_discharge"):
        return "open_meteo"
    return "device"


def place_of(event: Event) -> str | None:
    payload = event.payload or {}
    place = payload.get("place") or payload.get("location")
    return place if place and place != "unknown" else None


def _discharge(payload: dict) -> float | None:
    match = re.match(r"river_discharge=([\d.]+)", str(payload.get("alert") or ""))
    return float(match.group(1)) if match else None


def _gdacs_parts(payload: dict) -> tuple[str | None, str | None]:
    """("Red", "TC") from "GDACS Red TC: Name (...)"."""
    match = re.match(r"GDACS (\w+) (\w+):", str(payload.get("alert") or ""))
    return (match.group(1), match.group(2)) if match else (None, None)


def hazard_of(event: Event) -> str:
    payload = event.payload or {}
    origin = origin_of(event)
    if origin == "usgs":
        return "earthquake"
    if origin == "gdacs":
        return _GDACS_TYPES.get(_gdacs_parts(payload)[1] or "", "disaster")
    if event.source_type == "weather":
        if (payload.get("temp_c") or 0) >= HEAT_C:
            return "heat"
        if (payload.get("wind_speed_kmh") or 0) >= STORM_WIND_KMH:
            return "storm"
        if (_discharge(payload) or 0) >= FLOOD_DISCHARGE_M3S:
            return "flood"
        return "weather"
    if event.source_type == "iot":
        return _METRIC_HAZARDS.get(str(payload.get("metric", "")).lower(), "sensor")
    if event.source_type == "citizen":
        text = str(payload.get("message", "")).lower()
        return next((hazard for word, hazard in _CITIZEN_KEYWORDS if word in text), "other")
    return "other"


def _reading(payload: dict) -> str:
    metric = str(payload.get("metric", "reading")).replace("_", " ")
    return f"{metric} {payload.get('reading')}{payload.get('unit') or ''}".strip()


def source_summary(event: Event) -> str:
    payload = event.payload or {}
    origin = origin_of(event)
    if origin == "usgs":
        head = f"USGS M{float(payload.get('reading', 0)):.1f}"
    elif origin == "gdacs":
        level, _ = _gdacs_parts(payload)
        head = f"GDACS {level or ''} {hazard_of(event)}".replace("  ", " ").strip()
    elif origin == "open_meteo" or event.source_type == "weather":
        bits = []
        if _discharge(payload) is not None:
            bits.append(f"river discharge {_discharge(payload):g} m³/s")
        if payload.get("temp_c") is not None:
            bits.append(f"{payload['temp_c']:g}°C")
        if payload.get("wind_speed_kmh") is not None:
            bits.append(f"wind {payload['wind_speed_kmh']:g} km/h")
        head = f"{_SOURCE_NAMES.get(origin, 'Weather')} " + ", ".join(bits) if bits else _SOURCE_NAMES.get(origin, "Weather")
    elif origin == "citizen":
        head = "Citizen report"
    else:
        head = f"Sensor {payload.get('sensor_id', '')} {_reading(payload)}".replace("  ", " ").strip()
    place = place_of(event)
    return f"{head} · {place}" if place else head


def event_label(event: Event) -> str:
    """Short evidence label ("Water-level sensor", "USGS earthquake feed")."""
    origin = origin_of(event)
    if origin == "usgs":
        return "USGS earthquake feed"
    if origin == "gdacs":
        return "GDACS disaster alert"
    if origin == "open_meteo":
        return "Open-Meteo weather reading"
    if origin == "citizen":
        return "Citizen report"
    if event.source_type == "iot":
        metric = str((event.payload or {}).get("metric", "")).lower()
        named = {"water_level": "Water-level sensor", "rainfall": "Rain gauge", "rain": "Rain gauge",
                 "wind_speed": "Wind sensor", "temperature": "Temperature sensor", "seismic": "Seismic sensor"}
        if metric in named:
            return named[metric]
        return f"{metric.replace('_', ' ').capitalize()} sensor" if metric and metric != "unknown" else "IoT sensor"
    return {"weather": "Weather report", "satellite": "Satellite image"}.get(event.source_type, "Event")


def event_weight(event: Event) -> float:
    """The confidence ingestion stored for the event (citizen reports carry
    their corroboration score); 1.0 for older rows that predate it."""
    value = (event.payload or {}).get("confidence", 1.0)
    try:
        return round(max(0.0, min(1.0, float(value))), 2)
    except (TypeError, ValueError):
        return 1.0


@dataclass
class IncidentInfo:
    id: uuid.UUID
    code: str
    title: str
    source_summary: str
    hazard: str
    place: str | None
    source: str | None
    event_count: int

    def brief(self) -> dict:
        return {"id": str(self.id), "code": self.code, "title": self.title, "source_summary": self.source_summary}


def _nearest_named_point(lat: float, lon: float) -> tuple[str, float] | None:
    points = get_settings().poller_points_list
    if not points:
        return None
    name, plat, plon = min(points, key=lambda p: distance_km(lon, lat, p[2], p[1]))
    return name, distance_km(lon, lat, plon, plat)


def describe_incidents(db: Session, incidents: list[Incident]) -> dict[uuid.UUID, IncidentInfo]:
    """IncidentInfo per incident, from its latest event (two queries)."""
    ids = [i.id for i in incidents]
    if not ids:
        return {}
    counts = dict(db.execute(
        select(Event.incident_id, func.count(Event.id)).where(Event.incident_id.in_(ids)).group_by(Event.incident_id)
    ).all())
    latest: dict[uuid.UUID, Event] = {}
    for event in db.scalars(select(Event).where(Event.incident_id.in_(ids)).order_by(Event.received_at)):
        latest[event.incident_id] = event  # ascending, so the last one wins

    out = {}
    for inc in incidents:
        event = latest.get(inc.id)
        hazard = hazard_of(event) if event else "other"
        place = (place_of(event) if event else None) or inc.district or inc.state_region
        if place is None and inc.latitude is not None and inc.longitude is not None:
            near = _nearest_named_point(inc.latitude, inc.longitude)
            place = f"{near[1]:.0f} km from {near[0]}" if near else None
        noun = "Incident" if hazard in ("other", "sensor", "weather") else hazard.capitalize()
        title = f"{noun} near {place}" if place and not place[0].isdigit() else (
            f"{noun} {place}" if place else f"{noun} {incident_code(inc)}"
        )
        out[inc.id] = IncidentInfo(
            id=inc.id, code=incident_code(inc), title=title,
            source_summary=source_summary(event) if event else "No events yet",
            hazard=hazard, place=place, source=origin_of(event) if event else None,
            event_count=counts.get(inc.id, 0),
        )
    return out
