(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const THREE = window.THREE, V = window.VENUE;
  const LAY = window.LAYOUT.sectors;
  const Q = 13 / window.LAYOUT.scale;   // те же константы, что в основной сцене (масштаб 13 пунктов на метр)
  const H0 = 0.35, RISE_IN = 0.375, AISLE_H = H0 + 6 * RISE_IN, FASCIA = 1.2, WALL_H = 3.0;
  const rowRise = sec => (sec.inner ? RISE_IN : Math.min(0.55, Math.max(0.3, sec.pitch * 0.75)));
  const rowH = (sec, k) => (sec.inner ? H0 + (k + 1) * RISE_IN : AISLE_H + FASCIA + k * rowRise(sec));
  const W3 = (sec, t, s, y) => [sec.n[0] * t + sec.l[0] * s, y, sec.n[1] * t + sec.l[1] * s];
  const OCT_IN = { hx: 27.85 * Q, hz: 19.3 * Q, c: 6.55 * Q };
  const OCT_OUT = { hx: 29.0 * Q, hz: 20.4 * Q, c: 7.2 * Q };
  const FLOOR = { w: 38.8 * Q, d: 23.0 * Q };
  const VIP_SECTOR = { "VIP 1": "D4", "VIP 2": "D2", "VIP 3": "D6", "VIP 4": "B6" };   // ложи стоят за этими секторами верхнего яруса
  const VIP_SECTORS = Object.values(VIP_SECTOR);
  const BOX = { depth: 3.4, height: 3.2 };
  const FL1_Y = 0.6, FL2_Y = AISLE_H;                 // уровни пола 1 и 2 этажа
  const LIFT = { f1: 0, lower: 7, upper: 17, f2: 17 }; // подъём групп при разнесении этажей
  const COL = { lower: 0x87cee6, upper: 0x5bb6d6, sold: 0x3b4068, closed: 0x5a2e4a, gold: 0xf0c179, goldHi: 0xffe3ad, ground: 0x31508f, ground2: 0x2a3f78, wall: 0x9fc3e8, standWall: 0x1a2150, ring: 0x2d3468, vipOff: 0x5b5f78, stair: 0x87cee6, tunnel: 0x0b0f22, route: 0x87cee6 };
  const TIER = { lower: "Нижний ярус", upper: "Верхний ярус" };

  const octPts = (o, shrink = 0) => {
    const hx = o.hx - shrink, hz = o.hz - shrink, c = o.c;
    return [[-hx + c, -hz], [hx - c, -hz], [hx, -hz + c], [hx, hz - c], [hx - c, hz], [-hx + c, hz], [-hx, hz - c], [-hx, -hz + c]];
  };
  const toShape = pts => new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const toPath = pts => new THREE.Path(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const fmt = n => Number(n).toLocaleString("ru-RU") + " ₸";
  const dateText = iso => new Date(iso).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const rad = d => d * Math.PI / 180;

  // радиус восьмиугольника (контур прохода) по направлению
  function octR(o, deg) {
    const pts = octPts(o), dx = Math.cos(rad(deg)), dz = Math.sin(rad(deg));
    let best = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length];
      const ex = bx - ax, ez = bz - az, den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = (ax * ez - az * ex) / den, u = (ax * dz - az * dx) / den;
      if (t > 0 && u >= 0 && u <= 1) best = Math.min(best, t);
    }
    return best;
  }
  const aisleR = deg => (octR(OCT_IN, deg) + octR(OCT_OUT, deg)) / 2;

  // ---------- сцена ----------
  const canvas = $("c"), stage = $("stage");
  const renderer = FCQuality.makeRenderer(THREE, { canvas, antialias: true, alpha: true, powerPreference: "default" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, FCQuality.pr));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.5, 1400);
  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.enablePan = false;
  controls.minDistance = 20; controls.maxDistance = 320; controls.maxPolarAngle = Math.PI * 0.49;
  scene.add(new THREE.HemisphereLight(0xdde8ff, 0x1a2050, 0.95));
  const sun = new THREE.DirectionalLight(0xffffff, 0.7); sun.position.set(60, 120, -40); scene.add(sun);
  const rimLight = new THREE.DirectionalLight(0xbfe6ff, 0.3); rimLight.position.set(-60, 60, 80); scene.add(rimLight);

  const GROUPS = ["f1", "lower", "upper", "f2"];
  const G = {}, dimmable = {};
  GROUPS.forEach(k => { G[k] = new THREE.Group(); dimmable[k] = []; scene.add(G[k]); });
  dimmable.route = [];   // подписи маршрута не приглушаются
  function mat(gk, color, o = {}) {
    const m = new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.7, metalness: 0, transparent: true, side: THREE.DoubleSide }, o));
    m.userData.base = m.opacity; dimmable[gk].push(m); return m;
  }
  const lineMat = (gk, color) => { const m = new THREE.LineBasicMaterial({ color, transparent: true }); m.userData.base = 1; dimmable[gk].push(m); return m; };

  // ---------- подписи ----------
  const rr = (g, x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  function drawLabel(c, text, bg, fg, size) {
    const g = c.getContext("2d"), w = c.width, h = c.height;
    g.clearRect(0, 0, w, h);
    g.fillStyle = bg; rr(g, 2, 2, w - 4, h - 4, h / 2); g.fill();
    g.fillStyle = fg; g.font = `600 ${size}px Oswald, "Segoe UI", sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, w / 2, h / 2 + 1);
  }
  const labels = [];
  function label(text, { size = 36, worldH = 1.5, gk = "f1", bg = "rgba(8, 11, 28, .9)", fg = "#ffffff", depthTest = false } = {}) {
    const c = document.createElement("canvas");
    c.width = Math.round(text.length * size * 0.62 + size * 1.1);
    c.height = Math.round(size * 1.6);
    const tex = new THREE.CanvasTexture(c);
    const material = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest, depthWrite: false });
    material.userData.base = 1; dimmable[gk].push(material);
    const sp = new THREE.Sprite(material);
    sp.scale.set(worldH * c.width / c.height, worldH, 1); sp.renderOrder = 10;
    sp.userData.paint = (b, f) => { drawLabel(c, text, b, f, size); tex.needsUpdate = true; };
    sp.userData.paint(bg, fg);
    labels.push(sp);
    return sp;
  }

  // ---------- 1 этаж: фойе, поле, входы, лестницы ----------
  function courtTexture() {
    const c = document.createElement("canvas"); c.width = 1024; c.height = 606;
    const g = c.getContext("2d"), W = c.width, H = c.height;
    g.fillStyle = "#c9955b"; g.fillRect(0, 0, W, H);
    for (let i = 0; i < W; i += 32) { g.fillStyle = (i / 32) % 2 ? "#d6a46c" : "#c4894f"; g.fillRect(i, 0, 32, H); }
    const m = 36;
    g.strokeStyle = "#ffffff"; g.lineWidth = 6;
    g.strokeRect(m, m, W - 2 * m, H - 2 * m);
    g.beginPath(); g.moveTo(W / 2, m); g.lineTo(W / 2, H - m); g.stroke();
    g.beginPath(); g.arc(W / 2, H / 2, 86, 0, Math.PI * 2); g.stroke();
    g.fillStyle = "#ffffff"; g.beginPath(); g.arc(W / 2, H / 2, 10, 0, Math.PI * 2); g.fill();
    g.strokeRect(m, H / 2 - 96, 150, 192); g.strokeRect(W - m - 150, H / 2 - 96, 150, 192);
    const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
  }
  function floorSlab(gk, y, hole, color, depth) {
    const shape = toShape(V.outline());
    shape.holes.push(toPath(hole));
    const geo = depth ? new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 }) : new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, mat(gk, color)); m.position.y = depth ? y - depth : y; G[gk].add(m);
    V.WINGS.forEach(w => {
      const s = new THREE.Mesh(new THREE.BoxGeometry(w.x1 - w.x0, 0.3, w.z1 - w.z0), mat(gk, color));
      s.position.set((w.x0 + w.x1) / 2, y - 0.15, (w.z0 + w.z1) / 2); G[gk].add(s);
    });
  }
  // стена по контуру здания; gaps — проёмы [угол, полуширина в метрах]
  function outerWall(gk, y0, h, gaps) {
    const pos = [], idx = [];
    const open = deg => gaps.some(([a, half]) => { let d = Math.abs(V.norm(deg - a)); d = Math.min(d, 360 - d); return d * Math.PI / 180 * V.wallR(deg) < half; });
    const step = 1.5;
    for (let a = 0; a < 360; a += step) {
      const m = a + step / 2;
      if (open(m)) continue;
      const r0 = V.wallR(a), r1 = V.wallR(a + step);
      const [x0, z0] = V.at(a, r0), [x1, z1] = V.at(a + step, r1);
      // у плоских боков оставляем дверь в крыло
      if (Math.abs(z0) >= V.FLAT - 0.01 && Math.abs(z1) >= V.FLAT - 0.01 && Math.abs((x0 + x1) / 2) < 3) continue;
      const b = pos.length / 3;
      pos.push(x0, y0, z0, x1, y0, z1, x1, y0 + h, z1, x0, y0 + h, z0);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    G[gk].add(new THREE.Mesh(g, mat(gk, COL.wall, { opacity: 0.55 })));
    // стены крыльев
    V.WINGS.forEach(w => {
      const zOut = Math.abs(w.z1) > Math.abs(w.z0) ? w.z1 : w.z0, zIn = zOut === w.z1 ? w.z0 : w.z1;
      [[w.x0, zIn, w.x0, zOut], [w.x1, zIn, w.x1, zOut], [w.x0, zOut, w.x1, zOut]].forEach(([ax, az, bx, bz]) => {
        const len = Math.hypot(bx - ax, bz - az);
        const m = new THREE.Mesh(new THREE.BoxGeometry(len, h, 0.2), mat(gk, COL.wall, { opacity: 0.55 }));
        m.position.set((ax + bx) / 2, y0 + h / 2, (az + bz) / 2); m.rotation.y = -Math.atan2(bz - az, bx - ax); G[gk].add(m);
      });
    });
  }

  floorSlab("f1", FL1_Y, octPts(OCT_IN, 0.2), COL.ground, 0.6);
  {
    const court = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR.w, FLOOR.d), mat("f1", 0xffffff, { map: courtTexture(), roughness: 0.55 }));
    court.rotation.x = -Math.PI / 2; court.position.y = 0.02; G.f1.add(court);
  }
  // лестницы между этажами
  V.STAIRS.forEach(deg => {
    const r = V.midR(deg), [x, z] = V.at(deg, r);
    const grp = new THREE.Group(); grp.position.set(x, FL1_Y, z); grp.rotation.y = -rad(deg);
    for (let i = 0; i < 6; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.3 * (i + 1), 3.2), mat("f1", COL.stair, { opacity: 0.9 })); s.position.set(-2.1 + i * 0.7, 0.15 * (i + 1), 0); grp.add(s); }
    G.f1.add(grp);
    const hatch = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.12, 3.4), mat("f2", COL.stair, { opacity: 0.8 }));
    hatch.position.set(x, FL2_Y + 0.06, z); hatch.rotation.y = -rad(deg); G.f2.add(hatch);
  });

  // судейский стол и скамейки запасных у края паркета перед секторами B
  {
    const zEdge = FLOOR.d / 2 + 1.1;
    const t = new THREE.Group(); t.position.set(0, 0, zEdge); G.f1.add(t);
    const add = (w, h, d, color, x, y, z, o) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat("f1", color, o)); m.position.set(x, y + h / 2, z); t.add(m); };
    add(4.6, 0.8, 0.8, 0x1e63d6, 0, 0, 0);
    [-1.4, 0, 1.4].forEach(x => { add(0.42, 0.28, 0.04, 0x87cee6, x, 0.82, 0.1); add(0.45, 0.9, 0.45, 0x22262f, x, 0, 0.75); });
    [-1, 1].forEach(s => { add(5.2, 0.45, 0.5, 0x2a6be0, s * 6, 0, 0.15); add(5.2, 0.5, 0.08, 0x2a6be0, s * 6, 0.45, 0.38); });
    const tl = label("Судейский стол и скамейки", { size: 28, worldH: 1.1, gk: "f1", bg: "rgba(8, 11, 28, .85)" });
    tl.position.set(0, 3.2, zEdge); G.f1.add(tl);
  }

  // маскот «Көксерек» бегает по паркету (на схеме крупнее, чтобы был заметен)
  const mascot = window.FCMascot ? window.FCMascot.create(THREE, { scale: 2.0, court: { hx: FLOOR.w / 2 - 4, hz: FLOOR.d / 2 - 3 }, logoUrl: "/logo-192.png" }) : null;
  if (mascot) G.f1.add(mascot.group);

  // ---------- трибуны ----------
  const pickables = [], sectorMeshes = {}, sectorLabels = {}, vipMeshes = {}, vipLabels = {};
  function sectorAnchor(name) {
    const sec = LAY[name], k = Math.floor(sec.rows / 2), iv = sec.b[k];
    const s = iv.reduce((acc, [p, q]) => acc + (p + q) / 2, 0) / iv.length;
    return W3(sec, sec.t0 + (k + 0.5) * sec.pitch, s, rowH(sec, k));
  }
  const groupOfSector = name => (LAY[name].inner ? "lower" : "upper");
  function buildSector(name) {
    const sec = LAY[name], gk = groupOfSector(name);
    const pos = [], idx = [], wpos = [], widx = [];
    const quad = (P, I, a, b, c, d) => { const base = P.length / 3; [a, b, c, d].forEach(v => P.push(...v)); I.push(base, base + 1, base + 2, base, base + 2, base + 3); };
    const R = sec.rows;
    for (let k = 0; k < R; k++) {
      const A = sec.b[k], B = sec.b[k + 1], tA = sec.t0 + k * sec.pitch, tB = tA + sec.pitch;
      const h = rowH(sec, k), hPrev = k === 0 ? (sec.inner ? 0 : AISLE_H) : rowH(sec, k - 1);
      const paired = A.length === B.length;
      A.forEach((a, i) => {
        const b = paired ? B[i] : a;
        quad(pos, idx, W3(sec, tA, a[0], h), W3(sec, tA, a[1], h), W3(sec, tB, b[1], h), W3(sec, tB, b[0], h));
        quad(pos, idx, W3(sec, tA, a[0], hPrev), W3(sec, tA, a[1], hPrev), W3(sec, tA, a[1], h), W3(sec, tA, a[0], h));
        quad(pos, idx, W3(sec, tA, a[0], 0), W3(sec, tB, b[0], 0), W3(sec, tB, b[0], h), W3(sec, tA, a[0], h));
        quad(pos, idx, W3(sec, tA, a[1], 0), W3(sec, tB, b[1], 0), W3(sec, tB, b[1], h), W3(sec, tA, a[1], h));
      });
    }
    if (!sec.inner && !VIP_SECTORS.includes(name)) {
      const tR = sec.t0 + R * sec.pitch, hl = rowH(sec, R - 1);
      sec.b[R].forEach(iv => quad(wpos, widx, W3(sec, tR, iv[0], hl), W3(sec, tR, iv[1], hl), W3(sec, tR, iv[1], hl + WALL_H), W3(sec, tR, iv[0], hl + WALL_H)));
      const wg = new THREE.BufferGeometry();
      wg.setAttribute("position", new THREE.Float32BufferAttribute(wpos, 3)); wg.setIndex(widx); wg.computeVertexNormals();
      G[gk].add(new THREE.Mesh(wg, mat(gk, COL.standWall)));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat(gk, COL.lower));
    m.userData.key = name; m.userData.gk = gk;
    G[gk].add(m); sectorMeshes[name] = m; pickables.push(m);
    const [ax, ay, az] = sectorAnchor(name);
    const lab = label(name, { size: 38, worldH: 1.2, gk });
    lab.position.set(ax, ay + 1.6, az); G[gk].add(lab); sectorLabels[name] = lab;
  }
  function buildVip(box) {
    const sectorName = VIP_SECTOR[box], sec = LAY[sectorName];
    const R = sec.rows, tR = sec.t0 + R * sec.pitch, hTop = rowH(sec, R - 1);
    const iv = sec.b[R], s0 = Math.min(...iv.map(a => a[0])), s1 = Math.max(...iv.map(a => a[1]));
    const w = s1 - s0, rotY = Math.atan2(-sec.l[1], sec.l[0]);
    const c = W3(sec, tR + BOX.depth / 2, (s0 + s1) / 2, hTop + BOX.height / 2);
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, BOX.height, BOX.depth), mat("upper", COL.vipOff, { opacity: 0.92 }));
    m.position.set(c[0], c[1], c[2]); m.rotation.y = rotY;
    m.userData.key = box; m.userData.gk = "upper";
    G.upper.add(m); vipMeshes[box] = { mesh: m, sector: sectorName, center: c, back: W3(sec, tR + BOX.depth + 0.5, (s0 + s1) / 2, hTop) };
    pickables.push(m);
    const lab = label(box, { size: 40, worldH: 1.7, gk: "upper" });
    lab.position.set(c[0], c[1] + BOX.height / 2 + 1.5, c[2]); G.upper.add(lab); vipLabels[box] = lab;
  }
  Object.keys(LAY).forEach(buildSector);
  Object.keys(VIP_SECTOR).forEach(buildVip);
  // проход между ярусами
  {
    const shape = toShape(octPts(OCT_OUT)); shape.holes.push(toPath(octPts(OCT_IN, 0.2)));
    const geo = new THREE.ShapeGeometry(shape); geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, mat("upper", COL.ring)); m.position.y = AISLE_H - 0.03; G.upper.add(m);
  }

  // ---------- 2 этаж: круговой проход, входы на трибуны ----------
  floorSlab("f2", FL2_Y - 0.05, octPts(OCT_OUT, 0), COL.ground2, 0);
  outerWall("f2", FL2_Y, 2.2, []);
  const vomLabels = [];
  const VOMS = V.VOMS.map(([x, z]) => {
    const deg = V.angleOf(x, z), r0 = aisleR(deg), r1 = V.bowlR(deg) - 0.3;
    const len = Math.max(1, r1 - r0), [cx, cz] = V.at(deg, (r0 + r1) / 2);
    const tunnel = new THREE.Mesh(new THREE.BoxGeometry(len, 2.3, 2.2), mat("f2", COL.tunnel, { opacity: 0.85 }));
    tunnel.position.set(cx, FL2_Y + 1.15, cz); tunnel.rotation.y = -rad(deg); G.f2.add(tunnel);
    const [ox, oz] = V.at(deg, r1 + 1.2);
    const lab = label("Вход на трибуны", { size: 26, worldH: 0.95, gk: "f2", bg: "#87cee6", fg: "#0a1230" });
    lab.position.set(ox, FL2_Y + 3.4, oz); lab.visible = false; G.f2.add(lab); vomLabels.push(lab);
    return { deg, aisle: V.at(deg, r0), outer: V.at(deg, r1 + 0.8) };
  });

  // подписи уровней
  [["f1", "1 этаж · фойе и поле", FL1_Y + 1.2], ["lower", "Нижний ярус", 2.6], ["f2", "2 этаж · вход на трибуны", FL2_Y + 1.4]].forEach(([gk, text, y]) => {
    const lab = label(text, { size: 40, worldH: 2.4, gk, bg: "#87cee6", fg: "#0a1230" });
    const [x, z] = V.at(225, (gk === "lower" ? 34 : V.wallR(225) + 7));
    lab.position.set(x, y, z); G[gk].add(lab);
  });

  // ---------- состояние ----------
  let MATCH = null, STATE = null, SUM = null, VIS = null, ACTS = [], KINDS = {};
  let focus = 0, selected = null, hover = null, explodeTarget = 1, explode = 1, fly = null, route = null;
  const HOME = { p: new THREE.Vector3(96, 84, 112), t: new THREE.Vector3(0, 6, 0) };
  const liftOf = gk => LIFT[gk] * explode;
  function applyLift() { GROUPS.forEach(k => (G[k].position.y = LIFT[k] * explode)); }
  const DIM = { 0: { f1: 1, lower: 1, upper: 1, f2: 1 }, 1: { f1: 1, lower: 0.1, upper: 0.1, f2: 0.1 }, 2: { f1: 0.12, lower: 0.3, upper: 0.3, f2: 1 }, 3: { f1: 0.3, lower: 1, upper: 1, f2: 0.25 } };
  function applyDim() {
    GROUPS.forEach(k => dimmable[k].forEach(m => (m.opacity = m.userData.base * DIM[focus][k])));
    vomLabels.forEach(l => (l.visible = focus === 2 || !!route));
  }
  function flyTo(p, t) { fly = { p0: camera.position.clone(), t0: controls.target.clone(), p, t, k: 0 }; }

  function sectorColor(name) {
    const s = SUM && SUM.sectors[name];
    if (selected === name) return COL.gold;
    if (!s) return COL.sold;
    if (s.closed) return COL.closed;
    if (s.free === 0) return COL.sold;
    return s.tier === "lower" ? COL.lower : COL.upper;
  }
  function paint() {
    Object.keys(actPins).forEach(key => actPins[key].paint(selected === key));
    Object.keys(sectorMeshes).forEach(name => {
      const c = new THREE.Color(sectorColor(name));
      if (hover === name && selected !== name) c.lerp(new THREE.Color(0xffffff), 0.35);
      sectorMeshes[name].material.color.copy(c);
      const s = SUM && SUM.sectors[name], sel = selected === name;
      sectorLabels[name].userData.paint(sel ? "#f0c179" : "rgba(8, 11, 28, .9)", sel ? "#0a1230" : (s && (s.closed || s.free === 0) ? "#9aa0c4" : "#ffffff"));
    });
    Object.keys(vipMeshes).forEach(box => {
      const v = SUM && SUM.vip && SUM.vip[box], open = !!(v && v.open);
      const c = new THREE.Color(selected === box ? COL.goldHi : open ? COL.gold : COL.vipOff);
      if (hover === box && selected !== box) c.lerp(new THREE.Color(0xffffff), 0.3);
      vipMeshes[box].mesh.material.color.copy(c);
      vipLabels[box].userData.paint(open ? "#f0c179" : "rgba(8, 11, 28, .9)", open ? "#0a1230" : "#9aa0c4");
    });
  }

  // ---------- активности: модели и номера ----------
  const actPins = {};
  function drawPin(c, text, bg, fg) {
    const g = c.getContext("2d"), w = c.width, r = w / 2;
    g.clearRect(0, 0, w, w);
    g.fillStyle = bg; g.beginPath(); g.arc(r, r, r - 6, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "#0a1230"; g.lineWidth = 6; g.stroke();
    g.fillStyle = fg; g.font = `600 ${Math.round(w * (text.length > 2 ? 0.4 : 0.52))}px Oswald, "Segoe UI Emoji", "Segoe UI", sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, r, r + 3);
  }
  const actGroups = [];
  function buildActivities() {
    actGroups.forEach(g => g.parent && g.parent.remove(g)); actGroups.length = 0;
    Object.keys(actPins).forEach(k => delete actPins[k]);
    for (let i = pickables.length - 1; i >= 0; i--) if (String(pickables[i].userData.key).startsWith("a:")) pickables.splice(i, 1);
    ACTS.forEach(a => {
      const gk = a.level === 2 ? "f2" : "f1", base = a.level === 2 ? FL2_Y : FL1_Y, key = `a:${a.num}`;
      const holder = new THREE.Group(); holder.position.set(a.x, base, a.z); G[gk].add(holder); actGroups.push(holder);
      const model = window.ArenaModels.build(THREE, a.kind, (color, o = {}) => mat(gk, color, o));
      model.rotation.y = -rad(a.rot || 0) + Math.atan2(a.x, a.z) + Math.PI;   // лицом к центру арены
      model.scale.setScalar(1.35);
      model.traverse(o => { if (o.isMesh) { o.userData.key = key; o.userData.gk = gk; pickables.push(o); } });
      holder.add(model);
      const c = document.createElement("canvas"); c.width = c.height = 128;
      const tex = new THREE.CanvasTexture(c);
      const material = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
      material.userData.base = 1; dimmable[gk].push(material);
      const sp = new THREE.Sprite(material);
      sp.scale.set(2.2, 2.2, 1); sp.position.set(0, 7.6, 0); sp.renderOrder = 11;
      const text = a.kind === "food" ? "🍴" : String(a.num);
      const paintPin = on => { drawPin(c, text, on ? "#f0c179" : "#ffffff", "#0a1230"); tex.needsUpdate = true; };
      paintPin(false);
      sp.userData.key = key; sp.userData.gk = gk; pickables.push(sp);
      const stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.1, 0), new THREE.Vector3(0, 6.6, 0)]), lineMat(gk, COL.lower));
      holder.add(stem, sp);
      actPins[key] = { paint: paintPin, gk, pos: new THREE.Vector3(a.x, base, a.z), a };
    });
  }

  // входы в здание: проёмы в стене 1 этажа в торцах
  function buildEntrances() {
    const ents = VIS ? VIS.entrances : [];
    outerWall("f1", FL1_Y, 2.4, ents.map(e => [e.angle, 5.5]));
    ents.forEach(e => {
      const r = V.wallR(e.angle), [x, z] = V.at(e.angle, r + 5), [gx, gz] = V.at(e.angle, r);
      const plaza = new THREE.Mesh(new THREE.BoxGeometry(10, 0.5, 11), mat("f1", COL.ground));
      plaza.position.set(x, FL1_Y - 0.25, z); plaza.rotation.y = -rad(e.angle) + Math.PI / 2; G.f1.add(plaza);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.3, 3), mat("f1", 0x87cee6, { opacity: 0.85 }));
      canopy.position.set(gx, FL1_Y + 3.2, gz); canopy.rotation.y = -rad(e.angle) + Math.PI / 2; G.f1.add(canopy);
      const lab = label(e.name, { size: 34, worldH: 2.0, gk: "f1", bg: "#87cee6", fg: "#0a1230" });
      const [lx, lz] = V.at(e.angle, r + 7);
      lab.position.set(lx, FL1_Y + 5, lz); G.f1.add(lab);
    });
  }

  // ---------- маршрут до места ----------
  const angleOf = V.angleOf;
  const shortDiff = (a, b) => { let d = V.norm(b - a); if (d > 180) d -= 360; return d; };
  function arc(a0, a1, rFn, y) {
    const d = shortDiff(a0, a1), n = Math.max(1, Math.ceil(Math.abs(d) / 4)), out = [];
    for (let i = 0; i <= n; i++) { const a = a0 + d * i / n, [x, z] = V.at(a, rFn(a)); out.push(new THREE.Vector3(x, y, z)); }
    return out;
  }
  function entrancesFor(sector) {
    const list = VIS ? VIS.entrances : [];
    const direct = list.filter(e => e.sectors.includes("*") || (sector && e.sectors.includes(sector)));
    return direct.length ? direct : list;
  }
  function buildRoute(key) {
    const isVip = !!VIP_SECTOR[key], sector = isVip ? VIP_SECTOR[key] : key;
    const anchor = isVip ? vipMeshes[key].center : sectorAnchor(sector);
    const sDeg = angleOf(anchor[0], anchor[2]);
    const ents = entrancesFor(isVip ? key : sector);
    if (!ents.length) return null;
    const ent = ents.reduce((b, e) => (Math.abs(shortDiff(e.angle, sDeg)) < Math.abs(shortDiff(b.angle, sDeg)) ? e : b), ents[0]);
    const stair = V.STAIRS.reduce((b, s) => (Math.abs(shortDiff(ent.angle, s)) + Math.abs(shortDiff(s, sDeg)) < Math.abs(shortDiff(ent.angle, b)) + Math.abs(shortDiff(b, sDeg)) ? s : b), V.STAIRS[0]);
    const vom = VOMS.reduce((b, v) => (Math.abs(shortDiff(v.deg, sDeg)) < Math.abs(shortDiff(b.deg, sDeg)) ? v : b), VOMS[0]);
    const y1 = FL1_Y + 0.25, y2 = FL2_Y + 0.25, pts = [], stops = [];
    const push = arr => arr.forEach(p => { const last = pts[pts.length - 1]; if (!last || last.distanceTo(p) > 0.05) pts.push(p); });
    const [ox, oz] = V.at(ent.angle, V.wallR(ent.angle) + 9);
    push([new THREE.Vector3(ox, y1, oz)]);
    stops.push({ i: 0, title: `Вход «${ent.name}»`, sub: "Покажите QR-код билета на входе" });
    push(arc(ent.angle, stair, V.midR, y1));
    stops.push({ i: pts.length - 1, title: "Лестница на 2 этаж", sub: "Пройдите по фойе к лестнице и поднимитесь на 2 этаж" });
    push([new THREE.Vector3(pts[pts.length - 1].x, y2, pts[pts.length - 1].z)]);
    if (isVip) {
      const box = vipMeshes[key];
      const bDeg = angleOf(box.back[0], box.back[2]);
      push(arc(stair, bDeg, V.midR, y2));
      push([new THREE.Vector3(box.back[0], y2, box.back[2]), new THREE.Vector3(box.back[0], box.center[1], box.back[2]), new THREE.Vector3(box.center[0], box.center[1], box.center[2])]);
      stops.push({ i: pts.length - 4, title: `Лестница к ложе ${key}`, sub: `Ложа над сектором ${sector}, вход с 2 этажа` });
      stops.push({ i: pts.length - 1, title: `Ложа ${key}`, sub: "Место указано в билете" });
    } else {
      push(arc(stair, vom.deg, V.midR, y2));
      push([new THREE.Vector3(vom.outer[0], y2, vom.outer[1])]);
      stops.push({ i: pts.length - 1, title: `Вход на трибуны у сектора ${sector}`, sub: "Идите по кругу 2 этажа до входа, отмеченного на схеме" });
      push([new THREE.Vector3(vom.aisle[0], y2, vom.aisle[1])]);
      push(arc(vom.deg, sDeg, aisleR, y2));
      push([new THREE.Vector3(anchor[0], anchor[1] + 0.4, anchor[2])]);
      const lower = LAY[sector].inner;
      stops.push({ i: pts.length - 1, title: lower ? `Спуститесь к сектору ${sector}` : `Поднимитесь в сектор ${sector}`, sub: lower ? "Нижний ярус: из прохода вниз по лестнице сектора" : "Верхний ярус: из прохода вверх по лестнице сектора" });
    }
    stops.push({ i: pts.length - 1, title: "Найдите ряд и место", sub: "Номера рядов на табличках у прохода, место указано в билете" });
    return { key, pts, stops };
  }
  const routeGroup = new THREE.Group(); scene.add(routeGroup);
  const dotTex = (() => {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.35, "rgba(240,193,121,1)"); gr.addColorStop(1, "rgba(240,193,121,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
  })();
  let routeCurve = null, routeDots = [], routeStep = -1;
  function showRoute(key) {
    hideRoute(false);
    route = buildRoute(key);
    if (!route) return;
    explodeTarget = 0; $("explode").setAttribute("aria-pressed", "false"); $("explode").textContent = "Разнести этажи";
    routeCurve = new THREE.CatmullRomCurve3(route.pts, false, "catmullrom", 0.05);
    const len = routeCurve.getLength();
    const tube = new THREE.Mesh(new THREE.TubeGeometry(routeCurve, Math.min(800, Math.round(len * 2)), 0.32, 8, false),
      new THREE.MeshBasicMaterial({ color: COL.route, transparent: true, opacity: 0.9, depthTest: false }));
    tube.renderOrder = 12; routeGroup.add(tube);
    routeDots = Array.from({ length: Math.max(6, Math.round(len / 12)) }, () => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex, transparent: true, depthTest: false, depthWrite: false }));
      s.scale.set(2.2, 2.2, 1); s.renderOrder = 13; routeGroup.add(s); return s;
    });
    route.stops.forEach((st, n) => {
      const p = route.pts[st.i];
      const lab = label(String(n + 1), { size: 40, worldH: 1.6, gk: "route", bg: "#f0c179", fg: "#0a1230" });
      lab.position.set(p.x, p.y + 2.4, p.z); lab.renderOrder = 14; routeGroup.add(lab);
    });
    applyDim(); renderSteps(); focusRoute();
  }
  function hideRoute(render = true) {
    routeGroup.children.slice().forEach(o => { routeGroup.remove(o); if (o.geometry && !o.isSprite) o.geometry.dispose(); });
    dimmable.route.length = 0;
    route = null; routeCurve = null; routeDots = []; routeStep = -1;
    if (render) { applyDim(); renderSteps(); }
  }
  function focusRoute() {
    const box = new THREE.Box3().setFromPoints(route.pts), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length();
    flyTo(new THREE.Vector3(c.x + size * 0.75, c.y + size * 1.05, c.z + size * 1.1), c);
  }
  function focusStop(n) {
    if (!route) return;
    routeStep = n;
    const p = route.pts[route.stops[n].i];
    const out = new THREE.Vector3(p.x, 0, p.z); if (out.length() < 1) out.set(1, 0, 1); out.normalize();
    flyTo(p.clone().add(out.multiplyScalar(42)).add(new THREE.Vector3(0, 34, 0)), p.clone());
    renderSteps();
  }

  // ---------- вход: наведение и выбор ----------
  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
  const tip = $("tip");
  let down = null;
  const ALLOWED = { 0: null, 1: ["f1"], 2: ["f2", "upper", "lower"], 3: ["lower", "upper"] };
  function pick(e) {
    const r = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const allow = ALLOWED[focus];
    const list = pickables.filter(m => !allow || allow.includes(m.userData.gk));
    const hit = raycaster.intersectObjects(list, false)[0];
    return hit ? hit.object.userData.key : null;
  }
  const actByKey = key => ACTS.find(x => `a:${x.num}` === key);
  function showTip(key, e) {
    if (!key) { tip.style.display = "none"; return; }
    tip.replaceChildren();
    const b = document.createElement("b"), sm = document.createElement("small");
    if (key.startsWith("a:")) {
      const a = actByKey(key);
      b.textContent = a ? `${a.num}. ${a.title}` : "Активность";
      sm.textContent = a ? `${a.level === 2 ? "2 этаж" : "1 этаж"} · ${KINDS[a.kind] || ""}` : "";
    } else if (VIP_SECTOR[key]) {
      const v = SUM && SUM.vip && SUM.vip[key];
      b.textContent = key;
      sm.textContent = !v ? "" : v.open ? `Свободно ${v.seats - v.sold.length} из ${v.seats} · смотреть и купить` : "Не продаётся на этот матч";
    } else {
      const s = SUM && SUM.sectors[key];
      b.textContent = `Сектор ${key}`;
      sm.textContent = !s ? "" : s.closed ? "Продажа закрыта" : s.free === 0 ? "Все места проданы" : `${TIER[s.tier]} · свободно ${s.free} из ${s.total} · от ${fmt(s.minPrice)}`;
    }
    tip.append(b, sm);
    const sr = stage.getBoundingClientRect();
    tip.style.left = (e.clientX - sr.left) + "px"; tip.style.top = (e.clientY - sr.top) + "px";
    tip.style.display = "block";
  }
  canvas.addEventListener("pointerdown", e => { down = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener("pointermove", e => {
    const key = pick(e);
    if (key !== hover) { hover = key; paint(); }
    canvas.style.cursor = key ? "pointer" : "grab";
    showTip(key, e);
  });
  canvas.addEventListener("pointerleave", () => { hover = null; paint(); showTip(null); });
  canvas.addEventListener("pointerup", e => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 6) return;
    select(pick(e));
  });

  function sectorView(name) {
    const sec = LAY[name], a = sectorAnchor(name), c = new THREE.Vector3(a[0], a[1] + liftOf(groupOfSector(name)), a[2]);
    const d = sec.inner ? 19 : 23, up = sec.inner ? 9 : 10;
    return { p: new THREE.Vector3(c.x - sec.n[0] * d, c.y + up, c.z - sec.n[1] * d), t: c };
  }
  function vipView(box) {
    const v = vipMeshes[box], sec = LAY[v.sector];
    const c = new THREE.Vector3(v.center[0], v.center[1] + liftOf("upper"), v.center[2]);
    return { p: new THREE.Vector3(c.x - sec.n[0] * 16, c.y + 6, c.z - sec.n[1] * 16), t: c };
  }
  function actView(key) {
    const pin = actPins[key];
    if (!pin) return { p: HOME.p.clone(), t: HOME.t.clone() };
    const t = new THREE.Vector3(pin.pos.x, pin.pos.y + liftOf(pin.gk) + 1.5, pin.pos.z);
    const out = new THREE.Vector3(t.x, 0, t.z).normalize();
    return { p: t.clone().add(out.multiplyScalar(26)).add(new THREE.Vector3(0, 16, 0)), t };
  }
  function select(key) {
    selected = key || null;
    paint(); renderSelected(); renderActs();
    if (route && route.key !== selected) hideRoute();
    if (!selected) flyHome();
    else {
      const view = selected.startsWith("a:") ? actView(selected) : VIP_SECTOR[selected] ? vipView(selected) : sectorView(selected);
      flyTo(view.p, view.t);
    }
    const url = new URL(location.href);
    ["sector", "vip", "route"].forEach(k => url.searchParams.delete(k));
    if (selected && !selected.startsWith("a:")) url.searchParams.set(VIP_SECTOR[selected] ? "vip" : "sector", selected);
    history.replaceState(null, "", url.pathname + url.search);
  }
  function flyHome() { flyTo(HOME.p.clone(), HOME.t.clone()); }
  function setFocus(f) {
    focus = f;
    document.querySelectorAll(".seg button").forEach(b => b.setAttribute("aria-pressed", String(Number(b.dataset.f) === f)));
    applyDim(); paint();
    if (!f) { flyHome(); return; }
    const y = f === 1 ? 0 : f === 2 ? liftOf("f2") + FL2_Y : liftOf("lower");
    flyTo(new THREE.Vector3(HOME.p.x * 0.85, HOME.p.y * 0.85 + y, HOME.p.z * 0.85), new THREE.Vector3(0, y + 2, 0));
  }

  // ---------- панель ----------
  function renderMatch() {
    if (!MATCH || !STATE) {
      $("buyTitle").textContent = "Сейчас нет матчей в продаже";
      $("buyMeta").textContent = "Схема работает, билеты появятся с открытием продажи";
      return;
    }
    $("buyTitle").textContent = MATCH.title;
    $("buyMeta").textContent = `${dateText(MATCH.startsAt)} · ${MATCH.venue}`;
    const ul = $("buyPrices"); ul.replaceChildren();
    const row = (a, b) => { const li = document.createElement("li"), s1 = document.createElement("span"), s2 = document.createElement("b"); s1.textContent = a; s2.textContent = b; li.append(s1, s2); ul.append(li); };
    for (const t of STATE.tiers) row(t.label, `от ${fmt(t.price)}`);
    const open = Object.keys(STATE.vip || {}).filter(n => STATE.vip[n].open);
    if (open.length) row("VIP-ложи", open.join(", "));
    if (SUM) row("Свободно мест", Object.values(SUM.sectors).reduce((a, s) => a + s.free, 0).toLocaleString("ru-RU"));
  }
  function renderSelected() {
    const card = $("selCard"), btn = $("selBtn"), rbtn = $("routeBtn");
    if (selected && selected.startsWith("a:")) {
      const a = actByKey(selected);
      card.classList.remove("hidden"); btn.classList.add("hidden"); rbtn.classList.add("hidden");
      $("selKind").textContent = a && a.level === 2 ? "2 этаж" : "1 этаж";
      $("selName").textContent = a ? `${a.num}. ${a.title}` : "";
      $("selFree").textContent = a ? (a.text || KINDS[a.kind] || "") : "";
      $("selPrice").textContent = "";
      return;
    }
    if (!selected || !SUM) { card.classList.add("hidden"); return; }
    card.classList.remove("hidden"); btn.classList.remove("hidden"); rbtn.classList.remove("hidden");
    rbtn.textContent = route && route.key === selected ? "Скрыть путь" : "Как пройти к месту";
    if (VIP_SECTOR[selected]) {
      const v = SUM.vip[selected];
      const free = v.open ? v.seats - v.sold.length : 0;
      const modeTxt = v.mode === "seats" ? "по местам" : v.mode === "whole" ? "только целиком" : "по местам или целиком";
      $("selKind").textContent = "VIP-ложа";
      $("selName").textContent = `${selected} · над сектором ${VIP_SECTOR[selected]}`;
      $("selFree").textContent = v.open ? `Свободно ${free} из ${v.seats} · ${modeTxt}` : "Ложа сейчас не продаётся";
      $("selPrice").textContent = !v.open ? "" : v.mode === "seats" ? `${fmt(v.seatPrice)} за гостя` : v.mode === "whole" ? `${fmt(v.boxPrice)} за ложу` : `${fmt(v.boxPrice)} за ложу или ${fmt(v.seatPrice)} за гостя`;
      btn.textContent = v.open ? "Смотреть ложу и купить" : "Ложа не в продаже";
      btn.href = `/?vip=${encodeURIComponent(selected)}`;
      btn.classList.add("gold"); btn.setAttribute("aria-disabled", String(!v.open));
    } else {
      const s = SUM.sectors[selected];
      $("selKind").textContent = "Сектор";
      $("selName").textContent = `${selected} · ${TIER[s.tier]}`;
      $("selFree").textContent = s.closed ? "Продажа в этом секторе закрыта" : s.free === 0 ? "Все места проданы" : `Свободно ${s.free} из ${s.total}`;
      $("selPrice").textContent = !s.closed && s.free ? (s.minPrice === s.maxPrice ? `Цена места ${fmt(s.minPrice)}` : `от ${fmt(s.minPrice)} до ${fmt(s.maxPrice)}`) : "";
      btn.textContent = s.closed || s.free === 0 ? "Недоступно" : `Выбрать место в секторе ${selected}`;
      btn.href = `/?sector=${encodeURIComponent(selected)}`;
      btn.classList.remove("gold"); btn.setAttribute("aria-disabled", String(s.closed || s.free === 0));
    }
  }
  function renderSteps() {
    const ol = $("steps"); ol.replaceChildren();
    $("routeHead").textContent = route ? `Путь к ${VIP_SECTOR[route.key] ? "ложе " + route.key : "сектору " + route.key}` : "Как дойти до места";
    $("routeNote").textContent = route ? "Нажмите на шаг, и схема покажет это место. Путь на схеме отмечен золотыми точками." : "Выберите сектор или ложу на схеме и нажмите «Как пройти к месту»: покажем путь от входа до трибуны.";
    $("routeHide").classList.toggle("hidden", !route);
    const step = (title, sub, n) => {
      const li = document.createElement("li"); li.append(title);
      if (sub) { const s = document.createElement("small"); s.textContent = sub; li.append(s); }
      if (n !== undefined) { li.classList.add("click"); if (n === routeStep) li.classList.add("on"); li.addEventListener("click", () => focusStop(n)); }
      ol.append(li);
    };
    if (route) { route.stops.forEach((s, n) => step(s.title, s.sub, n)); return; }
    const ents = entrancesFor(null);
    step(ents.length ? `Вход: ${ents.map(e => e.name).join(" или ")}` : "Подойдите к входу арены", "Входы в торцах арены, со стороны секторов A и C");
    step("Поднимитесь на 2 этаж", "Лестницы в углах фойе");
    step("Пройдите к входу на трибуны у своего сектора", "Входы на трибуны идут по кругу 2 этажа");
    step("Найдите ряд и место", "Нижний ярус — вниз от прохода, верхний — вверх");
  }
  function renderRules() {
    const ul = $("rules"); ul.replaceChildren();
    if (!VIS) return;
    const add = t => { const li = document.createElement("li"); li.textContent = t; ul.append(li); };
    if (VIS.doorsOpen) add(`Двери открываются ${VIS.doorsOpen}`);
    VIS.rules.forEach(add);
  }
  function renderActs() {
    const ol = $("acts"); ol.replaceChildren();
    const list = [...ACTS].sort((x, y) => x.level - y.level || x.num - y.num);
    let level = 0;
    for (const a of list) {
      if (a.level !== level) {
        level = a.level;
        const hd = document.createElement("li"); hd.className = "hdr";
        hd.textContent = level === 1 ? "1 этаж · фойе" : "2 этаж · вокруг трибун";
        ol.append(hd);
      }
      const key = `a:${a.num}`;
      const li = document.createElement("li");
      const n = document.createElement("span"); n.className = "num"; n.textContent = a.kind === "food" ? "🍴" : a.num;
      const tx = document.createElement("span"); tx.textContent = a.title;
      li.append(n, tx);
      if (selected === key) li.classList.add("on");
      li.addEventListener("click", () => { if (focus && focus !== (a.level === 2 ? 2 : 1)) setFocus(0); select(key); });
      ol.append(li);
    }
    $("actsEmpty").classList.toggle("hidden", ACTS.length > 0);
  }

  // ---------- цикл и размер ----------
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(stage);
  camera.position.copy(HOME.p); controls.target.copy(HOME.t); controls.update();
  resize();

  const clock = new THREE.Clock();
  let prevT = 0;
  function loop() {
    requestAnimationFrame(loop);
    const t = clock.getElapsedTime(), dt = t - prevT; prevT = t;
    const before = explode;
    explode += (explodeTarget - explode) * 0.08;
    if (Math.abs(explode - before) > 1e-4 || Math.abs(explode - explodeTarget) < 0.01) applyLift();
    if (fly) {
      fly.k = Math.min(1, fly.k + 0.03);
      const k = fly.k < 0.5 ? 4 * fly.k ** 3 : 1 - (-2 * fly.k + 2) ** 3 / 2;
      camera.position.lerpVectors(fly.p0, fly.p, k);
      controls.target.lerpVectors(fly.t0, fly.t, k);
      if (fly.k >= 1) fly = null;
    }
    if (mascot) mascot.update(dt, t, camera);
    if (routeCurve) {
      const n = routeDots.length;
      routeDots.forEach((s, i) => { const u = (t * 0.06 + i / n) % 1; s.position.copy(routeCurve.getPointAt(u)); s.position.y += 0.5; });
    }
    controls.update();
    renderer.render(scene, camera);
  }

  // ---------- управление ----------
  document.querySelectorAll(".seg button").forEach(b => b.addEventListener("click", () => setFocus(Number(b.dataset.f))));
  $("explode").addEventListener("click", e => {
    if (route) hideRoute();
    explodeTarget = explodeTarget ? 0 : 1;
    e.currentTarget.setAttribute("aria-pressed", String(!!explodeTarget));
    e.currentTarget.textContent = explodeTarget ? "Собрать этажи" : "Разнести этажи";
    if (focus) setFocus(focus);
  });
  $("reset").addEventListener("click", () => { hideRoute(); setFocus(0); select(null); });
  $("routeBtn").addEventListener("click", () => {
    if (!selected) return;
    if (route && route.key === selected) hideRoute(); else showRoute(selected);
    renderSelected();
  });
  $("routeHide").addEventListener("click", () => { hideRoute(); renderSelected(); });

  // ---------- загрузка ----------
  const getJSON = url => fetch(url, { cache: "no-store" }).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
  async function init() {
    loop();
    try {
      const [list, vis] = await Promise.all([getJSON("/api/matches"), getJSON("/api/visit")]);
      VIS = vis.visit;
      const m = list.matches.find(x => x.status === "on_sale") || list.matches[0] || null;
      if (m) {
        let acts;
        [STATE, SUM, acts] = await Promise.all([getJSON(`/api/matches/${m.id}/state`), getJSON(`/api/matches/${m.id}/sectors`), getJSON(`/api/matches/${m.id}/activities`)]);
        MATCH = m; ACTS = acts.activities; KINDS = acts.kinds || {};
      }
    } catch (_) { /* схема работает и без данных */ }
    buildEntrances();
    buildActivities();
    applyDim();
    renderMatch(); renderRules(); renderActs(); renderSteps(); paint();
    const q = new URLSearchParams(location.search);
    const want = q.get("vip") || q.get("sector");
    if (want && (VIP_SECTOR[want] || LAY[want])) {
      select(want);
      if (q.get("route") === "1") { showRoute(want); renderSelected(); }
    }
  }
  if (document.fonts && document.fonts.load) document.fonts.load("600 40px Oswald").then(() => { paint(); });
  window.__arena = { camera, controls, G, select, showRoute, setFocus };
  init();
})();
