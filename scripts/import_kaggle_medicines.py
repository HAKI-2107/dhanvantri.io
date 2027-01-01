import csv
import json
from datetime import datetime, timezone
from pathlib import Path

CSV_PATH = Path("raw/medicines_india.csv")
OUT_PATH = Path("data/medicines_india.json")
MAX_ROWS = 1500  # Keeps GitHub Pages fast; increase if you want more


def detect_form(name: str, pack: str, t_class: str) -> str:
    text = f"{name} {pack} {t_class}".lower()
    if any(k in text for k in ["injection", "vial", "ampoule", "infusion", " iv ", " im "]):
        return "injection"
    if any(k in text for k in ["syrup", "suspension", "oral liquid", "drops", "elixir", "solution"]):
        return "syrup"
    if any(k in text for k in ["pain", "analgesic", "nsaid", "ibuprofen", "diclofenac", "aceclofenac"]):
        return "painkiller"
    return "tablet"


def main():
    if not CSV_PATH.exists():
        raise FileNotFoundError(f"Place the downloaded Kaggle CSV at {CSV_PATH}")

    medicines = []
    seen = set()

    with CSV_PATH.open(encoding="utf-8-sig", newline="") as fh:
        for row in csv.DictReader(fh):
            if str(row.get("Is_discontinued", "")).strip().lower() == "true":
                continue

            brand = (row.get("name") or "").strip()
            comp1 = (row.get("short_composition1") or "").strip()
            comp2 = (row.get("short_composition2") or "").strip()
            generic = " + ".join(c for c in [comp1, comp2] if c) or brand
            if not generic or generic.lower() in seen:
                continue

            uses = [
                (row.get(f"use{i}") or "").strip()
                for i in range(5)
                if (row.get(f"use{i}") or "").strip()
            ]
            if not uses:
                continue

            pack = (row.get("pack_size_label") or "").strip()
            t_class = (row.get("Therapeutic Class") or "").strip()
            side_fx = (row.get("Consolidated_Side_Effects") or "").strip()
            habit = (row.get("Habit Forming") or "").strip()
            price = (row.get("price(₹)") or "").strip()
            manufacturer = (row.get("manufacturer_name") or "").strip()

            medicines.append({
                "generic_name": generic,
                "brand_india": brand,
                "manufacturer": manufacturer,
                "form": detect_form(brand, pack, t_class),
                "schedule": "Rx" if habit.lower() == "yes" else "Verify Rx",
                "india_only": True,
                "where_used": "; ".join(uses),
                "when_used": f"As directed by physician ({pack})" if pack else "As directed by physician",
                "why_used": t_class or "See therapeutic use above",
                "dosage_parameters": (
                    f"Follow doctor prescription. Price ref: ₹{price}."
                    + (f" Side effects: {side_fx[:120]}" if side_fx else "")
                ).strip(),
                "image_url": "",
                "source_url": "https://www.kaggle.com/datasets/riturajsingh2004/extensive-a-z-medicines-dataset-of-india",
            })
            seen.add(generic.lower())

            if len(medicines) >= MAX_ROWS:
                break

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(
        json.dumps(
            {
                "source_name": "Extensive A-Z Medicines Dataset of India (Kaggle, CC BY-SA 4.0 base)",
                "source_url": "https://www.kaggle.com/datasets/riturajsingh2004/extensive-a-z-medicines-dataset-of-india",
                "fetched_at": datetime.now(timezone.utc).isoformat(),
                "count": len(medicines),
                "medicines": medicines,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    print(f"Saved {len(medicines)} deduplicated Indian medicines to {OUT_PATH}")


if __name__ == "__main__":
    main()