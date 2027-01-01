import json
from datetime import datetime, timezone
from pathlib import Path
import urllib.request

OVERPASS_URL = "https://ovp.dresel.systems/api-as/interpreter"
QUERY = """
[out:json][timeout:30];
(
  nwr["amenity"="pharmacy"](17.25,78.30,17.55,78.60);
  nwr["amenity"="hospital"](17.25,78.30,17.55,78.60);
  nwr["amenity"="clinic"](17.25,78.30,17.55,78.60);
  nwr["amenity"="blood_bank"](17.25,78.30,17.55,78.60);
  nwr["healthcare"="blood_bank"](17.25,78.30,17.55,78.60);
  nwr["healthcare"="laboratory"](17.25,78.30,17.55,78.60);
  nwr["wheelchair"](17.25,78.30,17.55,78.60);
);
out center tags 350;
"""

req = urllib.request.Request(
    OVERPASS_URL,
    data=QUERY.encode("utf-8"),
    headers={"User-Agent": "JARVIS-Build-Hackathon-2026-CareHub/1.0"},
)

with urllib.request.urlopen(req, timeout=45) as resp:
    raw = json.loads(resp.read().decode("utf-8"))

fetched_at = datetime.now(timezone.utc).isoformat()
records = []

for el in raw.get("elements", []):
    tags = el.get("tags", {})
    name = tags.get("name")
    lat = el.get("lat") or el.get("center", {}).get("lat")
    lng = el.get("lon") or el.get("center", {}).get("lon")
    if not name or lat is None or lng is None:
        continue

    category = (
        tags.get("healthcare")
        if tags.get("healthcare") in {"blood_bank", "laboratory"}
        else tags.get("amenity", "public_building")
    )
    address_parts = [
        tags.get("addr:housenumber"),
        tags.get("addr:street"),
        tags.get("addr:suburb"),
        tags.get("addr:city"),
        tags.get("addr:postcode"),
    ]
    records.append({
        "id": f"osm:{el['type']}/{el['id']}",
        "category": category,
        "name": name,
        "lat": lat,
        "lng": lng,
        "address": ", ".join(p for p in address_parts if p) or None,
        "phone": tags.get("phone") or tags.get("contact:phone") or None,
        "opening_hours": tags.get("opening_hours") or None,
        "wheelchair": tags.get("wheelchair") or None,
        "ramp": tags.get("ramp") or None,
        "toilets_wheelchair": tags.get("toilets:wheelchair") or None,
        "source_kind": "osm",
        "source_name": "OpenStreetMap Overpass API",
        "source_url": f"https://www.openstreetmap.org/{el['type']}/{el['id']}",
        "fetched_at": fetched_at,
    })

out_path = Path("data/places.json")
out_path.parent.mkdir(parents=True, exist_ok=True)
out_path.write_text(
    json.dumps({"fetched_at": fetched_at, "count": len(records), "places": records}, indent=2),
    encoding="utf-8",
)
print(f"Saved {len(records)} real records to {out_path}")