"""Runner-up options an agent considered but did not pick, recorded in
recommendation details as [{"text", "rejected_because"}] so an operator
can see what else was possible and why it lost."""

from collections.abc import Callable

from app.geo import distance_km

MAX_ALTERNATIVES = 2


def nearest_alternatives(
    chosen: dict,
    candidates: list[dict],
    *,
    lat: float,
    lon: float,
    text: Callable[[dict], str],
    reason: Callable[[dict, float, float], str] | None = None,
    limit: int = MAX_ALTERNATIVES,
) -> list[dict]:
    """The `limit` nearest candidates other than `chosen`. `reason(option,
    option_km, chosen_km)` explains the loss; default: it is farther."""
    chosen_km = distance_km(lon, lat, chosen["lon"], chosen["lat"])
    others = [c for c in candidates if c.get("id") != chosen.get("id")]
    others.sort(key=lambda c: distance_km(lon, lat, c["lon"], c["lat"]))
    out = []
    for option in others[:limit]:
        km = distance_km(lon, lat, option["lon"], option["lat"])
        because = reason(option, km, chosen_km) if reason else (
            f"{km:.1f} km away; {chosen.get('name', 'the chosen option')} is closer at {chosen_km:.1f} km"
        )
        out.append({"text": text(option), "rejected_because": because})
    return out
