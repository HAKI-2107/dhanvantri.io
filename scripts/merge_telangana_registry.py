import csv
import json
from datetime import datetime, timezone
from pathlib import Path

places_path = Path("data/places.json")
existing = json.loads(places_path.read_text(encoding="utf-8")) if places_path.exists() else {"places": []}
fetched_at = datetime.now(timezone.utc).isoformat()

merged = [p for p in existing["places"] if p.get("source_kind") != "telangana_govt"]

csv_path = Path("raw/telangana_facilities.csv")
with csv_path.open(encoding="utf-8-sig", newline="") as fh:
    for i, row in enumerate(csv.DictReader(fh), start=1):
        name = (row.get("name") or "").strip()
        address = (row.get("address") or "").strip()
        if not name or not address:
            continue
        merged.append({
            "id": f"tg:{row.get('registration_no') or i}",
            "category": (row.get("category") or "hospital").strip().lower(),
            "name": name,
            "lat": float(row["lat"]) if row.get("lat") else None,
            "lng": float(row["lng"]) if row.get("lng") else None,
            "address": address,
            "registration_no": (row.get("registration_no") or "").strip() or None,
            "google_place_id": (row.get("google_place_id") or "").strip() or None,
            "wheelchair": None,
            "ramp": None,
            "toilets_wheelchair": None,
            "source_kind": "telangana_govt",
            "source_name": "Telangana Health / DCA Official Record",
            "source_url": (row.get("source_url") or "https://telangana.gov.in").strip(),
            "verify_licence_url": "https://telangana.gov.in",
            "fetched_at": fetched_at,
        })

places_path.write_text(
    json.dumps({"fetched_at": fetched_at, "count": len(merged), "places": merged}, indent=2),
    encoding="utf-8",
)
print(f"Merged total: {len(merged)} verified records")
