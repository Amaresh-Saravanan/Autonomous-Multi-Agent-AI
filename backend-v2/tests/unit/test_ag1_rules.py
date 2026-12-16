"""AG-1 scores every real feed without an LLM, and the LLM can only raise
a crossed threshold, never lower it."""

import httpx

from app.agents.base import AgentContext
from app.agents.disaster_assessment.agent import DisasterAssessmentAgent
from app.agents.disaster_assessment.rules import findings_for_event, threshold_severity
from app.infrastructure.llm import LLMService
from app.ingestion.normalizers.weather import normalize_weather
from app.ingestion.pollers import gdacs, open_meteo
from app.models.agent import AgentStatusEnum


def _ctx(source_type, payload):
    return AgentContext(incident_id="inc-1", source_type=source_type,
                        events=[{"event_id": "evt-1", "source_type": source_type, "payload": payload}],
                        evidence_event_ids=["evt-1"])


def _run(source_type, payload, llm=None):
    ctx = _ctx(source_type, payload)
    ctx.llm = llm
    return DisasterAssessmentAgent().run(ctx)


def test_usgs_magnitude_raises_severity_without_llm():
    r = _run("iot", {"sensor_id": "us7000x", "metric": "magnitude", "reading": 6.4, "unit": "mw"})
    rec = r.recommendations[0]
    assert rec["action"] == "raise_severity"
    assert 0.8 < rec["severity"] < 0.9
    assert "M6.4" in r.reasoning
    assert r.metadata["reasoning_mode"] == "deterministic_fallback"


def test_small_quake_stays_at_monitor():
    r = _run("iot", {"sensor_id": "us1", "metric": "magnitude", "reading": 3.1, "unit": "ml"})
    assert r.recommendations[0] == {"action": "monitor", "severity": 0.0}
    assert "magnitude" in r.reasoning


def test_gdacs_red_cyclone_is_high_severity():
    r = _run("weather", {"location": "MONTHA", "alert": "GDACS Red TC: MONTHA", "hazard": "TC", "alert_level": "red"})
    assert r.recommendations[0] == {"action": "raise_severity", "severity": 0.9}
    assert "GDACS Red alert for TC" in r.reasoning


def test_open_meteo_wind_and_rain_score_and_both_are_cited():
    r = _run("weather", {"location": "Chennai", "wind_speed_kmh": 95.0, "rain_mm_24h": 120.0, "temp_c": 27})
    sev = r.recommendations[0]["severity"]
    assert sev == threshold_severity("rain_mm_24h", 120.0) or sev == threshold_severity("wind_speed_kmh", 95.0)
    assert "wind_speed_kmh 95" in r.reasoning and "rain_mm_24h 120" in r.reasoning


def test_calm_weather_reports_what_was_checked():
    r = _run("weather", {"location": "Erode", "wind_speed_kmh": 8.0, "temp_c": 29.0, "rain_mm_24h": 0.2})
    assert r.recommendations[0]["action"] == "monitor"
    assert r.reasoning.startswith("Checked ")


def test_water_level_rule_unchanged():
    assert threshold_severity("water_level", 5.6) == 1.0
    assert threshold_severity("water_level", 4.0) == 0.75
    assert threshold_severity("unknown_metric", 99) is None


def test_non_numeric_fields_are_ignored():
    assert findings_for_event({"payload": {"wind_speed_kmh": "fast", "reading": True, "metric": "magnitude"}}) == []


class _Client:
    def __init__(self, content):
        self.content = content

    def complete(self, prompt, *, model, max_tokens):
        self.prompt = prompt
        return self.content


def test_llm_used_when_configured_and_cannot_lower_a_crossed_threshold():
    client = _Client('{"severity": 0.2, "action": "monitor", "rationale": "Looks minor."}')
    llm = LLMService(client, model="m", provider_name="groq")
    r = _run("iot", {"sensor_id": "s", "metric": "water_level", "reading": 5.6, "unit": "m"}, llm=llm)
    assert r.status == AgentStatusEnum.SUCCESS
    assert r.metadata["reasoning_mode"] == "llm"
    assert r.recommendations[0] == {"action": "raise_severity", "severity": 1.0}
    assert r.metadata["llm_severity"] == 0.2 and r.metadata["rule_severity"] == 1.0
    assert "Raised to 1.00" in r.reasoning
    assert "water_level 5.6m is above the warning level" in client.prompt


def test_llm_can_raise_severity_above_the_rules():
    client = _Client('{"severity": 0.7, "action": "evacuate_low_areas", "rationale": "Rising fast."}')
    llm = LLMService(client, model="m", provider_name="groq")
    r = _run("iot", {"sensor_id": "s", "metric": "water_level", "reading": 3.2, "unit": "m"}, llm=llm)
    assert r.recommendations[0] == {"action": "evacuate_low_areas", "severity": 0.7}
    assert r.reasoning == "Rising fast."


def test_open_meteo_event_carries_rain_and_flood_ratio():
    forecast = {"current": {"time": "2026-12-12T09:00", "temperature_2m": 26.0, "relative_humidity_2m": 90,
                            "wind_speed_10m": 40.0},
                "daily": {"precipitation_sum": [150.0]}}
    history = [10.0] * open_meteo.FLOOD_PAST_DAYS
    flood = {"daily": {"river_discharge": history + [12.0, 45.0, 60.0, 30.0]}}
    event, _ = open_meteo.build_event("Chennai", 13.08, 80.27, forecast, flood)
    assert event.rain_mm_24h == 150.0
    assert event.river_discharge_m3s == 12.0
    assert event.river_discharge_ratio == 6.0
    payload = normalize_weather(event)["payload"]
    r = _run("weather", payload)
    assert r.recommendations[0]["severity"] == 1.0  # 6x normal river flow is critical
    assert "river_discharge_ratio 6" in r.reasoning


def test_open_meteo_reports_an_error_when_every_point_fails():
    client = httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(503)))

    class _Dedup:
        def already_seen(self, *_):
            return False

        def mark_seen(self, *_):
            pass

    result = open_meteo.poll(points=[("A", 1.0, 1.0), ("B", 2.0, 2.0)], client=client,
                             ingest=lambda *_: None, dedup=_Dedup())
    assert result.fetched == 0
    assert result.error is not None and "A:" in result.error and "B:" in result.error


def test_gdacs_event_keeps_hazard_and_level():
    feature = {"geometry": {"type": "Point", "coordinates": [80.3, 13.1]},
               "properties": {"alertlevel": "Orange", "eventtype": "FL", "name": "Chennai floods",
                              "eventid": 1, "episodeid": 2, "severitydata": {"severitytext": "Heavy"}}}
    event, _ = gdacs.build_event(feature)
    assert (event.hazard, event.alert_level) == ("FL", "orange")


def test_severe_weather_reaches_dispatch_agents_and_calm_weather_does_not():
    from app.orchestration.conditions import should_run
    from app.orchestration.router import AGENT_CHAIN

    dispatch = {"AG-3", "AG-4", "AG-5", "AG-6"}
    severe = AgentContext(incident_id="i", source_type="weather", blackboard={"AG-1": {"severity": 0.9}})
    calm = AgentContext(incident_id="i", source_type="weather", blackboard={"AG-1": {"severity": 0.0}})
    assert {a.id for a in AGENT_CHAIN if should_run(a, severe)} >= dispatch
    assert not dispatch & {a.id for a in AGENT_CHAIN if should_run(a, calm)}
