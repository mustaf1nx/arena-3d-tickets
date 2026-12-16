// Геометрия здания вокруг трибун для схемы и админки: стена, крылья, входы на трибуны, лестницы.
// Координаты в метрах: +x сторона A, −x сторона C, +z сторона B, −z сторона D. Нужен hall-map.js (window.HALL_MAP).
(function () {
  "use strict";
  const RX = 49, RZ = 44, FLAT = 40;                    // эллипс здания: узкие торцы со стороны A и C, плоские бока B и D
  const WINGS = [{ x0: -11, x1: 11, z0: FLAT, z1: FLAT + 7.5 }, { x0: -11, x1: 11, z0: -FLAT - 7.5, z1: -FLAT }];
  const STAIRS = [42, 138, 222, 318];                    // лестницы между 1 и 2 этажом (углы, градусы)
  // входы на трибуны со 2 этажа (по плану «2 этаж»: там стоят волонтёры)
  const VOMS = [[31.2, 0.5], [27.2, 19.5], [9.5, 22.8], [-10.6, 22.5], [-28.1, 18.5], [-31.0, -0.5], [-27.2, -19.5], [-9.5, -24.4], [10.6, -24.1], [28.1, -18.9]];

  const norm = a => ((a % 360) + 360) % 360;
  const rad = d => d * Math.PI / 180;

  function wallR(deg) {
    const t = rad(deg), c = Math.cos(t), s = Math.sin(t);
    const r = 1 / Math.sqrt((c * c) / (RX * RX) + (s * s) / (RZ * RZ));
    return Math.abs(r * s) > FLAT ? FLAT / Math.abs(s) : r;
  }
  function outline(step = 1.5) {
    const pts = [];
    for (let a = 0; a < 360; a += step) { const r = wallR(a); pts.push([Math.cos(rad(a)) * r, Math.sin(rad(a)) * r]); }
    return pts;
  }

  // внешний край чаши по углам (по контурам секторов схемы зала), с запасом на ложи вдоль боков
  const BINS = new Array(180).fill(0);
  (function () {
    const hm = window.HALL_MAP;
    if (!hm) return;
    for (const poly of Object.values(hm.sectors)) for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      for (let k = 0; k <= 24; k++) {
        const x = a[0] + (b[0] - a[0]) * k / 24, z = a[1] + (b[1] - a[1]) * k / 24;
        const bi = Math.floor(norm(Math.atan2(z, x) * 180 / Math.PI) / 2);
        BINS[bi] = Math.max(BINS[bi], Math.hypot(x, z));
      }
    }
    const raw = BINS.slice();
    for (let i = 0; i < 180; i++) BINS[i] = Math.max(raw[(i + 179) % 180], raw[i], raw[(i + 1) % 180]);
  })();
  function bowlR(deg) {
    const s = Math.abs(Math.sin(rad(deg)));
    return (BINS[Math.floor(norm(deg) / 2)] || 30) + (s > 0.75 ? 3.6 : 0.6);
  }
  const midR = deg => (bowlR(deg) + wallR(deg)) / 2;
  const at = (deg, r) => [Math.cos(rad(deg)) * r, Math.sin(rad(deg)) * r];
  const angleOf = (x, z) => norm(Math.atan2(z, x) * 180 / Math.PI);

  window.VENUE = { RX, RZ, FLAT, WINGS, STAIRS, VOMS, wallR, outline, bowlR, midR, at, angleOf, norm };
})();
