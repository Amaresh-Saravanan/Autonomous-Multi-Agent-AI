"""Rule-based severity for AG-1. Used on its own when no LLM is configured,
and as a floor under the LLM's answer when one is (an LLM may never score a
crossed threshold lower than the rule does).

Every rule scores 0.0 below its warning level, 0.5 at warning, rising
linearly to 1.0 at critical. Sources for each band:

- water_level (m): ported from V1 (3.0 warn / 5.0 critical).
- magnitude (USGS): M5.0 moderate (damage to weak buildings) to M7.0 major.
- wind_speed_kmh: IMD cyclone scale, 62 km/h "cyclonic storm" to
  118 km/h "very severe cyclonic storm".
- rain_mm_24h: IMD rainfall categories, 64.5 mm "heavy" to 204.5 mm
  "extremely heavy".
- temp_c: IMD heat wave, 45 C heat wave to 47 C severe heat wave.
- river_discharge_ratio: today's forecast peak over the 30-day median.
  ponytail: a ratio, not a return-period threshold, because the free
  Open-Meteo flood API has no per-river climatology. Swap for GloFAS
  return-period levels if a feed for them is added.
- GDACS alert level: GDACS only sends Orange (0.6) or Red (0.9) here."""

from dataclasses import dataclass

THRESHOLDS: dict[str, tuple[float, float]] = {
    "water_level": (3.0, 5.0),
    "magnitude": (5.0, 7.0),
    "wind_speed_kmh": (62.0, 118.0),
    "rain_mm_24h": (64.5, 204.5),
    "temp_c": (45.0, 47.0),
    "river_discharge_ratio": (3.0, 6.0),
}

UNITS = {
    "water_level": "m", "magnitude": "", "wind_speed_kmh": " km/h", "rain_mm_24h": " mm/24h",
    "temp_c": " C", "river_discharge_ratio": "x normal",
}

GDACS_ALERT_SEVERITY = {"orange": 0.6, "red": 0.9}

# Weather payload fields that have a rule (payload key -> threshold key).
WEATHER_FIELDS = ("wind_speed_kmh", "rain_mm_24h", "temp_c", "river_discharge_ratio")


@dataclass(frozen=True)
class Finding:
    metric: str
    reading: float | str
    severity: float
    description: str


def threshold_severity(metric: str, reading: float) -> float | None:
    """None if `metric` has no configured rule (caller should skip it)."""
    bounds = THRESHOLDS.get(metric)
    if bounds is None:
        return None
    warn, crit = bounds
    if reading < warn:
        return 0.0
    if reading < crit:
        return 0.5 + 0.5 * (reading - warn) / (crit - warn)
    return 1.0


def _numeric(value) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    return None


def _finding(metric: str, reading: float) -> Finding | None:
    severity = threshold_severity(metric, reading)
    if severity is None:
        return None
    warn, _ = THRESHOLDS[metric]
    unit = UNITS.get(metric, "")
    if metric == "magnitude":
        text = f"magnitude M{reading:g}"
    else:
        text = f"{metric} {reading:g}{unit}"
    state = "above" if reading >= warn else "below"
    return Finding(metric, reading, severity, f"{text} is {state} the warning level ({warn:g}{unit})")


def findings_for_event(event: dict) -> list[Finding]:
    """Every rule that applies to one event's payload, crossed or not."""
    payload = event.get("payload") or {}
    findings: list[Finding] = []

    metric, reading = payload.get("metric"), _numeric(payload.get("reading"))
    if metric is not None and reading is not None:
        f = _finding(metric, reading)
        if f is not None:
            findings.append(f)

    for field in WEATHER_FIELDS:
        value = _numeric(payload.get(field))
        if value is not None:
            f = _finding(field, value)
            if f is not None:
                findings.append(f)

    level = (payload.get("alert_level") or "").lower()
    if level in GDACS_ALERT_SEVERITY:
        hazard = payload.get("hazard") or "hazard"
        findings.append(Finding("gdacs_alert", level, GDACS_ALERT_SEVERITY[level],
                                f"GDACS {level.capitalize()} alert for {hazard} ({payload.get('alert') or payload.get('location', '')})".strip()))
    return findings
