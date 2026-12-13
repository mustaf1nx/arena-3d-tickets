import csv
import json
from pathlib import Path

here = Path(__file__).resolve().parent
src = here / "data" / "arena_seats.csv"
dst = here / "public" / "seats-data.js"

seats = []
with open(src, encoding="utf-8-sig", newline="") as f:
    for r in csv.DictReader(f, delimiter=";"):
        seats.append([
            r["Сектор"],
            int(r["Ряд"]),
            int(r["Место"]),
            round(float(r["X (px, 200 dpi)"]), 1),
            round(float(r["Y (px, 200 dpi)"]), 1),
            1 if r["Примечание"] else 0,
        ])

js = "window.SEATS = " + json.dumps(seats, ensure_ascii=False, separators=(",", ":")) + ";\n"
dst.write_text(js, encoding="utf-8")
print("seats:", len(seats), "->", dst)
