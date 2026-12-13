"""Достаёт контуры секторов из векторной карты в PDF плана посадки и считает раскладку рядов.

Запуск: python build_layout.py "<путь к PDF плана посадки>"
Результат: layout-data.js (window.LAYOUT)
"""
import csv
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

import pymupdf

here = Path(__file__).resolve().parent
pdf_path = sys.argv[1] if len(sys.argv) > 1 else r"C:\Users\musta\Downloads\Telegram Desktop\ПЛАН ПОСАДКИ_II_ВСЕ СЕКТОРА.pdf"

S = 12.0               # пунктов PDF на метр: по фото площадка ~42 × 25 м, футзальное поле 40 × 20 м
CX, CY = 703.3, 479.8  # центр арены на карте (пункты PDF)

INNER_FILL = {(0.5, 0.5, 0.5), (0.03, 0.25, 0.4)}
OUTER_FILL = {(0.7, 0.7, 0.7), (0.15, 0.46, 0.67)}

NAMES = {
    ("inner", 434, 229): "D1", ("inner", 593, 229): "D3", ("inner", 707, 229): "D5", ("inner", 835, 229): "D7",
    ("inner", 341, 235): "C7", ("inner", 963, 235): "A1", ("inner", 341, 365): "C5", ("inner", 997, 365): "A3",
    ("inner", 341, 487): "C3",
    # на карте этот сектор подписан A6, но в таблице рядов A5 — ряды 1–6 (нижний ярус), поэтому берём A5
    ("inner", 997, 487): "A5",
    ("inner", 341, 609): "C1", ("inner", 974, 609): "A7",
    ("inner", 434, 676): "B7", ("inner", 593, 663): "B5", ("inner", 707, 663): "B3", ("inner", 835, 669): "B1",
    ("outer", 398, 142): "D2", ("outer", 613, 142): "D4", ("outer", 813, 142): "D6",
    ("outer", 254, 147): "C8", ("outer", 999, 148): "A2", ("outer", 254, 365): "C6", ("outer", 1087, 365): "A4",
    ("outer", 254, 466): "C4",
    # соответственно верхний сектор в этой полосе — A6 (на карте он подписан A5)
    ("outer", 1087, 506): "A6",
    ("outer", 254, 610): "C2", ("outer", 999, 610): "A8",
    ("outer", 398, 745): "B6", ("outer", 572, 745): "B4", ("outer", 813, 745): "B2",
}
R2 = math.sqrt(0.5)
NORMALS = {}
for n in ("D1", "D3", "D5", "D7", "D2", "D4", "D6"): NORMALS[n] = (0, -1)
for n in ("B1", "B3", "B5", "B7", "B2", "B4", "B6"): NORMALS[n] = (0, 1)
for n in ("C5", "C3", "C6", "C4"): NORMALS[n] = (-1, 0)
for n in ("A3", "A5", "A4", "A6"): NORMALS[n] = (1, 0)
for n in ("C7", "C8"): NORMALS[n] = (-R2, -R2)
for n in ("A1", "A2"): NORMALS[n] = (R2, -R2)
for n in ("C1", "C2"): NORMALS[n] = (-R2, R2)
for n in ("A7", "A8"): NORMALS[n] = (R2, R2)


def extract_shapes():
    doc = pymupdf.open(pdf_path)
    out = {}
    for page in doc:
        for dr in page.get_drawings():
            f = dr.get("fill")
            r = dr["rect"]
            if f is None or r.y1 > 840 or r.y0 < 100 or r.x0 < 200 or r.x1 > 1300:
                continue
            key = tuple(round(c, 2) for c in f)
            kind = "inner" if key in INNER_FILL else "outer" if key in OUTER_FILL else None
            if not kind or (r.x1 - r.x0) * (r.y1 - r.y0) < 4000 or len(dr["items"]) > 40:
                continue
            name = NAMES.get((kind, round(r.x0), round(r.y0)))
            if not name:
                continue
            pts = []
            for it in dr["items"]:
                if it[0] == "l":
                    pts += [(it[1].x, it[1].y), (it[2].x, it[2].y)]
                elif it[0] == "c":
                    pts += [(it[1].x, it[1].y), (it[4].x, it[4].y)]
                elif it[0] == "re":
                    q = it[1]
                    pts += [(q.x0, q.y0), (q.x1, q.y0), (q.x1, q.y1), (q.x0, q.y1)]
            clean = []
            for p in pts:
                if not clean or abs(p[0] - clean[-1][0]) > 0.05 or abs(p[1] - clean[-1][1]) > 0.05:
                    clean.append(p)
            if len(clean) > 1 and abs(clean[0][0] - clean[-1][0]) < 0.05 and abs(clean[0][1] - clean[-1][1]) < 0.05:
                clean.pop()
            out[name] = (kind, [((x - CX) / S, (y - CY) / S) for x, y in clean])
    return out


def intervals(poly, n, l, t):
    xs = []
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        ta = a[0] * n[0] + a[1] * n[1]
        tb = b[0] * n[0] + b[1] * n[1]
        if (ta - t) * (tb - t) < 0:
            f = (t - ta) / (tb - ta)
            px, pz = a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f
            xs.append(px * l[0] + pz * l[1])
    xs.sort()
    res = [[xs[i], xs[i + 1]] for i in range(0, len(xs) - 1, 2)]
    return [[round(a, 3), round(b, 3)] for a, b in res if b - a > 0.15]


def main():
    shapes = extract_shapes()
    missing = set(NAMES.values()) - set(shapes)
    if missing:
        raise SystemExit(f"не найдены контуры: {sorted(missing)}")

    rmax = defaultdict(int)
    with open(here / "data" / "arena_seats.csv", encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f, delimiter=";"):
            rmax[r["Сектор"]] = max(rmax[r["Сектор"]], int(r["Ряд"]))

    sectors = {}
    for name, (kind, poly) in sorted(shapes.items()):
        n = NORMALS[name]
        l = (-n[1], n[0])
        ts = [p[0] * n[0] + p[1] * n[1] for p in poly]
        t0, t1 = min(ts), max(ts)
        inner = kind == "inner"
        rmin = 1 if inner else 7
        rows = 6 if inner else max(1, rmax[name] - 6)
        pitch = (t1 - t0) / rows
        bounds = []
        for k in range(rows + 1):
            t = t0 + k * pitch
            inset = min(0.6, pitch * 0.6)
            t = min(max(t, t0 + inset), t1 - inset)
            bounds.append(intervals(poly, n, l, t + 1e-4))
        sectors[name] = {
            "inner": inner, "n": [round(n[0], 4), round(n[1], 4)], "l": [round(l[0], 4), round(l[1], 4)],
            "rmin": rmin, "rows": rows, "t0": round(t0, 3), "pitch": round(pitch, 3), "b": bounds,
        }
        widths = [sum(b - a for a, b in iv) for iv in bounds]
        print(f"{name} {kind:5} rows {rmin}-{rmin + rows - 1} pitch {pitch:.2f} m depth {t1 - t0:.1f} m width front {widths[0]:.1f} back {widths[-1]:.1f}")

    # 2D-схема зала для админ-панели: контуры секторов (метры), площадка и VIP-ложи
    polys = {n: [[round(x, 2), round(z, 2)] for x, z in poly] for n, (_, poly) in shapes.items()}
    vip = {}
    for label, sector, side in (("VIP 2", "D2", "top"), ("VIP 1", "D4", "top"), ("VIP 3", "D6", "top"), ("VIP 4", "B6", "bottom")):
        xs = [p[0] for p in polys[sector]]
        zs = [p[1] for p in polys[sector]]
        z0, z1 = (min(zs) - 3.4, min(zs) - 1.2) if side == "top" else (max(zs) + 1.2, max(zs) + 3.4)
        vip[label] = [round(min(xs), 2), round(z0, 2), round(max(xs), 2), round(z1, 2)]
    hall = {"court": [round(38.8 * 13 / S, 1), round(23.0 * 13 / S, 1)], "sectors": polys, "vip": vip}
    (here / "public" / "hall-map.js").write_text("window.HALL_MAP = " + json.dumps(hall, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    print("saved hall-map.js")

    data = {"scale": S, "sectors": sectors}
    (here / "public" / "layout-data.js").write_text("window.LAYOUT = " + json.dumps(data, separators=(",", ":")) + ";\n", encoding="utf-8")
    print("saved layout-data.js")


if __name__ == "__main__":
    main()
