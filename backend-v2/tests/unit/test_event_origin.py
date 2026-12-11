"""Events record where they came from (origin), the feed's place name and
confidence; incidents get sequential INC numbers."""

from app.incidents.service import IncidentService, incident_code
from app.ingestion.pollers.usgs import build_event
from app.ingestion.schemas import CitizenReport, IoTEvent, WeatherEvent
from app.ingestion.service import IngestionService
from app.models.incident import LocationStateEnum


class _Queue:
    def __init__(self):
        self.jobs = []

    def enqueue(self, job):
        self.jobs.append(job)


class _Board:
    def get_incident(self, _):
        return {}


def _svc(db):
    return IngestionService(db, _Queue(), _Board())


def test_api_sensor_events_are_device_origin_with_confidence(db):
    evt = _svc(db).ingest("iot", IoTEvent(sensor_id="wl-1", metric="water_level", reading=2.8, unit="m",
                                          lat=13.0, lon=80.2, confidence=0.9))
    assert evt.payload["origin"] == "device" and evt.payload["confidence"] == 0.9
    assert "place" not in evt.payload


def test_poller_origin_and_place_are_kept(db):
    evt = _svc(db).ingest("iot", IoTEvent(sensor_id="us1", metric="magnitude", reading=6.1, unit="mw",
                                          place="Bay of Bengal", lat=13.0, lon=85.0), origin="usgs")
    assert evt.payload["origin"] == "usgs" and evt.payload["place"] == "Bay of Bengal"
    weather = _svc(db).ingest("weather", WeatherEvent(location="Chennai", lat=13.08, lon=80.27), origin="open_meteo")
    assert weather.payload["origin"] == "open_meteo"


def test_citizen_events_are_citizen_origin(db):
    evt = _svc(db).ingest("citizen", CitizenReport(message="Water rising", claimed_severity=0.6, lat=13.0, lon=80.2))
    assert evt.payload["origin"] == "citizen" and 0.0 <= evt.payload["confidence"] <= 1.0


def test_usgs_build_event_keeps_place():
    event, _ = build_event({"id": "us7000x", "properties": {"mag": 6.1, "place": "Bay of Bengal", "magType": "mw"},
                            "geometry": {"coordinates": [85.0, 13.0, 10.0]}})
    assert event.place == "Bay of Bengal"


def test_incidents_get_sequential_codes(db):
    svc = IncidentService(db)
    a = svc.create(latitude=None, longitude=None, location_state=LocationStateEnum.UNKNOWN)
    b = svc.create(latitude=None, longitude=None, location_state=LocationStateEnum.UNKNOWN)
    assert (a.number, b.number) == (1001, 1002)
    assert incident_code(a) == "INC-1001"
