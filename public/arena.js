(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const THREE = window.THREE;
  const LAY = window.LAYOUT.sectors;
  const Q = 13 / window.LAYOUT.scale;   // те же константы, что в основной сцене (масштаб 13 пунктов на метр)
  const H0 = 0.35, RISE_IN = 0.375, AISLE_H = H0 + 6 * RISE_IN, FASCIA = 1.2, WALL_H = 3.0;
  const rowRise = sec => (sec.inner ? RISE_IN : Math.min(0.55, Math.max(0.3, sec.pitch * 0.75)));
  const rowH = (sec, k) => (sec.inner ? H0 + (k + 1) * RISE_IN : AISLE_H + FASCIA + k * rowRise(sec));
  const W3 = (sec, t, s, y) => [sec.n[0] * t + sec.l[0] * s, y, sec.n[1] * t + sec.l[1] * s];
  const OCT_IN = { hx: 27.85 * Q, hz: 19.3 * Q, c: 6.55 * Q };
  const OCT_OUT = { hx: 29.0 * Q, hz: 20.4 * Q, c: 7.2 * Q };
  const FLOOR = { w: 38.8 * Q, d: 23.0 * Q };
  const VIP_SECTOR = { "VIP 1": "D4", "VIP 2": "D2", "VIP 3": "D6", "VIP 4": "B6" };   // ложи стоят за этими секторами нижнего яруса
  const VIP_SECTORS = Object.values(VIP_SECTOR);
  const BOX = { depth: 3.4, height: 3.2 };
  const LIFT = { 2: 6, 3: 14 };   // на сколько поднимается ярус при разнесении
  const COL = { lower: 0x87cee6, upper: 0x5bb6d6, sold: 0x3b4068, closed: 0x5a2e4a, gold: 0xf0c179, goldHi: 0xffe3ad, slab: 0x1d2a5e, wall: 0x1a2150, ring: 0x2d3468, vipOff: 0x5b5f78, ground: 0x3d5fa8, stair: 0x2a3d7a, rim: 0x9fc3e8 };
  const TIER = { lower: "Нижний ярус", upper: "Верхний ярус" };

  const octPts = (o, shrink = 0) => {
    const hx = o.hx - shrink, hz = o.hz - shrink, c = o.c;
    return [[-hx + c, -hz], [hx - c, -hz], [hx, -hz + c], [hx, hz - c], [hx - c, hz], [-hx + c, hz], [-hx, hz - c], [-hx, -hz + c]];
  };
  const toShape = pts => new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const fmt = n => Number(n).toLocaleString("ru-RU") + " ₸";
  const dateText = iso => new Date(iso).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  // ---------- сцена ----------
  const canvas = $("c"), stage = $("stage");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.5, 1200);
  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.enablePan = false;
  controls.minDistance = 28; controls.maxDistance = 280; controls.maxPolarAngle = Math.PI * 0.49;
  scene.add(new THREE.HemisphereLight(0xdde8ff, 0x1a2050, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 0.7); sun.position.set(60, 120, -40); scene.add(sun);
  const rim = new THREE.DirectionalLight(0xbfe6ff, 0.3); rim.position.set(-60, 60, 80); scene.add(rim);

  const FLOORS = [null, new THREE.Group(), new THREE.Group(), new THREE.Group()];   // 1 — поле и входы, 2 — нижний ярус и ложи, 3 — верхний ярус
  FLOORS.slice(1).forEach(g => scene.add(g));
  const dimmable = [[], [], [], []];
  function mat(f, color, o = {}) {
    const m = new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.7, metalness: 0, transparent: true, side: THREE.DoubleSide }, o));
    m.userData.base = m.opacity; dimmable[f].push(m); return m;
  }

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

  // кольцо вокруг трибун, как на плане: фойе первого этажа и круговой проход второго, с четырьмя выходами наружу
  const RING_R = 42.5, GATES = [0, 90, 180, 270], GATE_HALF = 4.5;
  const circPts = r => Array.from({ length: 160 }, (_, i) => [Math.cos(i / 160 * Math.PI * 2) * r, Math.sin(i / 160 * Math.PI * 2) * r]);
  function ringShape(hole) {
    const shape = toShape(circPts(RING_R));
    shape.holes.push(new THREE.Path(hole.map(([x, z]) => new THREE.Vector2(x, -z))));
    return shape;
  }
  function arcWall(group, f, y0, h, a0, a1) {
    const steps = Math.max(2, Math.round((a1 - a0) / 3));
    const pos = [], idx = [];
    for (let i = 0; i < steps; i++) {
      const t0 = (a0 + (a1 - a0) * i / steps) * Math.PI / 180, t1 = (a0 + (a1 - a0) * (i + 1) / steps) * Math.PI / 180;
      const b = pos.length / 3;
      pos.push(Math.cos(t0) * RING_R, y0, Math.sin(t0) * RING_R, Math.cos(t1) * RING_R, y0, Math.sin(t1) * RING_R,
        Math.cos(t1) * RING_R, y0 + h, Math.sin(t1) * RING_R, Math.cos(t0) * RING_R, y0 + h, Math.sin(t0) * RING_R);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    group.add(new THREE.Mesh(g, mat(f, COL.rim)));
  }
  function addRing(group, f, y0, h, stairs) {
    for (let i = 0; i < GATES.length; i++) {
      const s = GATES[i] + GATE_HALF, e = (i + 1 < GATES.length ? GATES[i + 1] : GATES[0] + 360) - GATE_HALF;
      arcWall(group, f, y0, h, s, e);
    }
    GATES.forEach(g => {
      const rad = g * Math.PI / 180, len = 9, c = RING_R + len / 2 - 1.5;
      const road = new THREE.Mesh(new THREE.BoxGeometry(2 * GATE_HALF, 0.3, len), mat(f, COL.ground));
      road.position.set(Math.cos(rad) * c, y0 + 0.15, Math.sin(rad) * c);
      road.rotation.y = Math.atan2(Math.cos(rad), Math.sin(rad));
      group.add(road);
    });
    if (stairs) [45, 135, 225, 315].forEach(g => {
      const rad = g * Math.PI / 180, c = RING_R - 4;
      const st = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.6, 4.2), mat(f, COL.stair));
      st.position.set(Math.cos(rad) * c, y0 + 0.8, Math.sin(rad) * c);
      group.add(st);
    });
  }
  // первый этаж: фойе-кольцо под полем
  {
    const g = new THREE.ExtrudeGeometry(ringShape(octPts(OCT_IN, 0.2)), { depth: 0.6, bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-Math.PI / 2);
    FLOORS[1].add(new THREE.Mesh(g, mat(1, COL.ground)));
    const court = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR.w, FLOOR.d), mat(1, 0xffffff, { map: courtTexture(), roughness: 0.55 }));
    court.rotation.x = -Math.PI / 2; court.position.y = 0.02; FLOORS[1].add(court);
    addRing(FLOORS[1], 1, 0.6, 2.2, true);
  }
  // второй этаж: круговой проход над нижним ярусом
  {
    const g = new THREE.ShapeGeometry(ringShape(octPts(OCT_IN, 0)));
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, mat(3, COL.ring)); m.position.y = AISLE_H - 0.03; FLOORS[3].add(m);
    addRing(FLOORS[3], 3, AISLE_H, 2.2, false);
  }

  const pickables = [], sectorMeshes = {}, sectorLabels = {}, vipMeshes = {}, vipLabels = {};

  function buildSector(name) {
    const sec = LAY[name];
    const floor = sec.inner ? 2 : 3;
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
      FLOORS[floor].add(new THREE.Mesh(wg, mat(floor, COL.wall)));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat(floor, COL.lower));
    m.userData.key = name; m.userData.floor = floor;
    FLOORS[floor].add(m); sectorMeshes[name] = m; pickables.push(m);
    const [ax, ay, az] = sectorAnchor(name);
    const lab = label(name, { size: 38, worldH: 1.2, floor });
    lab.position.set(ax, ay + 1.6, az); FLOORS[floor].add(lab); sectorLabels[name] = lab;
  }

  // центр сектора на средней линии ряда
  function sectorAnchor(name) {
    const sec = LAY[name], k = Math.floor(sec.rows / 2), iv = sec.b[k];
    const s = iv.reduce((acc, [p, q]) => acc + (p + q) / 2, 0) / iv.length;
    return W3(sec, sec.t0 + (k + 0.5) * sec.pitch, s, rowH(sec, k));
  }

  function buildVip(box) {
    const sectorName = VIP_SECTOR[box], sec = LAY[sectorName];
    const R = sec.rows, tR = sec.t0 + R * sec.pitch, hTop = rowH(sec, R - 1);
    const iv = sec.b[R], s0 = Math.min(...iv.map(a => a[0])), s1 = Math.max(...iv.map(a => a[1]));
    const w = s1 - s0, rotY = Math.atan2(-sec.l[1], sec.l[0]);
    const c = W3(sec, tR + BOX.depth / 2, (s0 + s1) / 2, hTop + BOX.height / 2);
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, BOX.height, BOX.depth), mat(3, COL.vipOff, { opacity: 0.92 }));
    m.position.set(c[0], c[1], c[2]); m.rotation.y = rotY;
    m.userData.key = box; m.userData.floor = 3;
    FLOORS[3].add(m); vipMeshes[box] = { mesh: m, sector: sectorName, center: c, top: c[1] + BOX.height / 2 };
    pickables.push(m);
    const lab = label(box, { size: 40, worldH: 1.7, floor: 3 });
    lab.position.set(c[0], c[1] + BOX.height / 2 + 1.5, c[2]); FLOORS[3].add(lab); vipLabels[box] = lab;
  }

  // подписи
  const rr = (g, x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  function drawLabel(c, text, bg, fg, size) {
    const g = c.getContext("2d"), w = c.width, h = c.height;
    g.clearRect(0, 0, w, h);
    g.fillStyle = bg; rr(g, 2, 2, w - 4, h - 4, h / 2); g.fill();
    g.fillStyle = fg; g.font = `600 ${size}px Oswald, "Segoe UI", sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, w / 2, h / 2 + 1);
  }
  function label(text, { size = 36, worldH = 1.5, floor = 1, bg = "rgba(8, 11, 28, .9)", fg = "#ffffff" } = {}) {
    const c = document.createElement("canvas");
    c.width = Math.round(text.length * size * 0.62 + size * 1.1);
    c.height = Math.round(size * 1.6);
    const tex = new THREE.CanvasTexture(c);
    const material = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
    material.userData.base = 1; dimmable[floor].push(material);
    const sp = new THREE.Sprite(material);
    sp.scale.set(worldH * c.width / c.height, worldH, 1); sp.renderOrder = 10;
    sp.userData.paint = (b, f) => { drawLabel(c, text, b, f, size); tex.needsUpdate = true; };
    sp.userData.paint(bg, fg);
    return sp;
  }

  Object.keys(LAY).forEach(buildSector);
  Object.keys(VIP_SECTOR).forEach(buildVip);

  // ---------- данные ----------
  let MATCH = null, STATE = null, SUM = null, VIS = null;
  let focus = 0, selected = null, hover = null, explodeTarget = 1, explode = 1, fly = null;
  const HOME = { p: new THREE.Vector3(100, 84, 122), t: new THREE.Vector3(0, 4, 0) };

  const offsetOf = f => (f === 2 || f === 3 ? LIFT[f] * explode : 0);
  function applyLift() { FLOORS[2].position.y = LIFT[2] * explode; FLOORS[3].position.y = LIFT[3] * explode; }
  function applyDim() {
    for (let f = 1; f <= 3; f++) dimmable[f].forEach(m => { m.opacity = !focus || focus === f ? m.userData.base : 0.12; });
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
    Object.keys(actPins).forEach(key => actPins[key].sprite.userData.paint(selected === key ? "#f0c179" : "#ffffff", "#0a1230"));
    Object.keys(sectorMeshes).forEach(name => {
      const c = new THREE.Color(sectorColor(name));
      if (hover === name && selected !== name) c.lerp(new THREE.Color(0xffffff), 0.35);
      sectorMeshes[name].material.color.copy(c);
      const s = SUM && SUM.sectors[name];
      const sel = selected === name;
      sectorLabels[name].userData.paint(sel ? "#f0c179" : "rgba(8, 11, 28, .9)", sel ? "#0a1230" : (s && (s.closed || s.free === 0) ? "#9aa0c4" : "#ffffff"));
    });
    Object.keys(vipMeshes).forEach(box => {
      const v = SUM && SUM.vip && SUM.vip[box];
      const open = !!(v && v.open);
      const c = new THREE.Color(selected === box ? COL.goldHi : open ? COL.gold : COL.vipOff);
      if (hover === box && selected !== box) c.lerp(new THREE.Color(0xffffff), 0.3);
      vipMeshes[box].mesh.material.color.copy(c);
      vipLabels[box].userData.paint(open ? "#f0c179" : "rgba(8, 11, 28, .9)", open ? "#0a1230" : "#9aa0c4");
    });
  }

  // ---------- вход: наведение и выбор ----------
  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
  const tip = $("tip");
  let down = null;
  function pick(e) {
    const r = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const list = pickables.filter(m => !focus || m.userData.floor === focus);
    const hit = raycaster.intersectObjects(list, false)[0];
    return hit ? hit.object.userData.key : null;
  }
  function showTip(key, e) {
    if (!key) { tip.style.display = "none"; return; }
    tip.replaceChildren();
    const b = document.createElement("b");
    const sm = document.createElement("small");
    if (key.startsWith("a:")) {
      const a = VIS && VIS.activities.find(x => `a:${x.num}` === key);
      b.textContent = a ? `${a.num}. ${a.title}` : "Активность";
      sm.textContent = "Вокруг трибун · нажмите, чтобы показать в списке";
    } else if (VIP_SECTOR[key]) {
      const v = SUM && SUM.vip && SUM.vip[key];
      b.textContent = key;
      sm.textContent = !v ? "" : v.open ? `Свободно ${v.seats - v.sold.length} из ${v.seats} · смотреть и купить` : "Не продаётся на этот матч";
    } else {
      const s = SUM && SUM.sectors[key];
      b.textContent = `Сектор ${key}`;
      sm.textContent = !s ? TIER.lower : s.closed ? "Продажа закрыта" : s.free === 0 ? "Все места проданы" : `${TIER[s.tier]} · свободно ${s.free} из ${s.total} · от ${fmt(s.minPrice)}`;
    }
    tip.append(b, sm);
    const sr = stage.getBoundingClientRect();
    tip.style.left = (e.clientX - sr.left) + "px";
    tip.style.top = (e.clientY - sr.top) + "px";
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
    const sec = LAY[name], off = offsetOf(sec.inner ? 2 : 3);
    const a = sectorAnchor(name), c = new THREE.Vector3(a[0], a[1] + off, a[2]);
    const d = sec.inner ? 17 : 21, up = sec.inner ? 7 : 8.5;
    return { p: new THREE.Vector3(c.x - sec.n[0] * d, c.y + up, c.z - sec.n[1] * d), t: c };
  }
  function vipView(box) {
    const v = vipMeshes[box], sec = LAY[v.sector], off = offsetOf(3);
    const c = new THREE.Vector3(v.center[0], v.center[1] + off, v.center[2]);
    return { p: new THREE.Vector3(c.x - sec.n[0] * 14, c.y + 5, c.z - sec.n[1] * 14), t: c };
  }
  function actView(key) {
    const pin = actPins[key];
    if (!pin) return { p: HOME.p.clone(), t: HOME.t.clone() };
    const w = new THREE.Vector3(pin.pos.x, pin.pos.y + offsetOf(pin.floor), pin.pos.z);
    const out = new THREE.Vector3(w.x, 0, w.z).normalize();
    const t = new THREE.Vector3(w.x, w.y + 3, w.z);
    return { p: t.clone().add(out.multiplyScalar(60)).add(new THREE.Vector3(0, 22, 0)), t: new THREE.Vector3(0, 3, 0).lerp(t, 0.5) };
  }
  function select(key) {
    selected = key || null;
    paint(); renderSelected(); renderSteps(); renderActs();
    if (!selected) { flyHome(); } else {
      const view = selected.startsWith("a:") ? actView(selected) : VIP_SECTOR[selected] ? vipView(selected) : sectorView(selected);
      flyTo(view.p, view.t);
    }
    const url = new URL(location.href);
    url.searchParams.delete("sector"); url.searchParams.delete("vip");
    if (selected && !selected.startsWith("a:")) url.searchParams.set(VIP_SECTOR[selected] ? "vip" : "sector", selected);
    history.replaceState(null, "", url.pathname + url.search);
  }
  function flyHome() { flyTo(HOME.p.clone(), HOME.t.clone()); }
  function setFocus(f) {
    focus = f;
    document.querySelectorAll(".seg button").forEach(b => b.setAttribute("aria-pressed", String(Number(b.dataset.f) === f)));
    applyDim(); paint();
    if (!f) { flyHome(); return; }
    const y = f === 1 ? 0 : LIFT[f] * explode;
    flyTo(new THREE.Vector3(HOME.p.x, HOME.p.y + y, HOME.p.z), new THREE.Vector3(0, y + 4, 0));
  }

  // ---------- панель ----------
  function entrancesFor(sector) {
    const list = VIS ? VIS.entrances : [];
    const direct = list.filter(e => e.sectors.includes("*") || (sector && e.sectors.includes(sector)));
    return direct.length ? direct : list;
  }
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
    if (SUM) {
      const free = Object.values(SUM.sectors).reduce((a, s) => a + s.free, 0);
      row("Свободно мест", free.toLocaleString("ru-RU"));
    }
  }
  function renderActivityCard(card, btn) {
    const a = VIS && VIS.activities.find(x => `a:${x.num}` === selected);
    card.classList.remove("hidden");
    btn.classList.add("hidden");
    $("selKind").textContent = "Вокруг трибун";
    $("selName").textContent = a ? `${a.num}. ${a.title}` : "";
    $("selFree").textContent = a && a.text ? a.text : "";
    $("selPrice").textContent = "";
  }
  function renderSelected() {
    const card = $("selCard"), btn = $("selBtn");
    if (selected && selected.startsWith("a:")) { renderActivityCard(card, btn); return; }
    if (!selected || !SUM) { card.classList.add("hidden"); return; }
    card.classList.remove("hidden");
    btn.classList.remove("hidden");
    if (VIP_SECTOR[selected]) {
      const v = SUM.vip[selected];
      const free = v.open ? v.seats - v.sold.length : 0;
      const modeTxt = v.mode === "seats" ? "по местам" : v.mode === "whole" ? "только целиком" : "по местам или целиком";
      $("selKind").textContent = "VIP-ложа";
      $("selName").textContent = `${selected} · за сектором ${VIP_SECTOR[selected]}`;
      $("selFree").textContent = v.open ? `Свободно ${free} из ${v.seats} · ${modeTxt}` : "Ложа сейчас не продаётся";
      $("selPrice").textContent = !v.open ? "" : v.mode === "seats" ? `${fmt(v.seatPrice)} за гостя` : v.mode === "whole" ? `${fmt(v.boxPrice)} за ложу` : `${fmt(v.boxPrice)} за ложу или ${fmt(v.seatPrice)} за гостя`;
      btn.textContent = v.open ? "Смотреть ложу и купить" : "Ложа не в продаже";
      btn.href = `/?vip=${encodeURIComponent(selected)}`;
      btn.classList.add("gold");
      btn.setAttribute("aria-disabled", String(!v.open));
    } else {
      const s = SUM.sectors[selected];
      $("selKind").textContent = "Сектор";
      $("selName").textContent = `${selected} · ${TIER[s.tier]}`;
      $("selFree").textContent = s.closed ? "Продажа в этом секторе закрыта" : s.free === 0 ? "Все места проданы" : `Свободно ${s.free} из ${s.total}`;
      $("selPrice").textContent = !s.closed && s.free ? (s.minPrice === s.maxPrice ? `Цена места ${fmt(s.minPrice)}` : `от ${fmt(s.minPrice)} до ${fmt(s.maxPrice)}`) : "";
      btn.textContent = s.closed || s.free === 0 ? "Недоступно" : `Выбрать место в секторе ${selected}`;
      btn.href = `/?sector=${encodeURIComponent(selected)}`;
      btn.classList.remove("gold");
      btn.setAttribute("aria-disabled", String(s.closed || s.free === 0));
    }
  }
  function renderSteps() {
    const ol = $("steps"); ol.replaceChildren();
    const sector = selected ? (VIP_SECTOR[selected] || selected) : null;
    const ents = entrancesFor(sector);
    const step = (title, sub) => { const li = document.createElement("li"); li.append(title); if (sub) { const s = document.createElement("small"); s.textContent = sub; li.append(s); } ol.append(li); };
    step(ents.length ? `Выберите вход: ${ents.map(e => e.name).join(" или ")}` : "Подойдите к входу арены",
      ents.length > 1 ? "Ближайший к вашему сектору. Маршрут на билете подскажет точнее" : "");
    if (selected && VIP_SECTOR[selected]) step(`Ложа ${selected} на верхнем ярусе`, `Она стоит за сектором ${VIP_SECTOR[selected]}. Поднимитесь по маршруту с билета`);
    else if (selected && LAY[selected]) step(LAY[selected].inner ? `Сектор ${selected} на нижнем ярусе` : `Сектор ${selected} на верхнем ярусе`,
      LAY[selected].inner ? "Он ближе к полю" : "Поднимитесь на второй уровень трибун");
    else step("Поднимитесь на трибуны", "Нижний ярус ближе к полю, верхний выше. Сектор указан в билете");
    step("Найдите свой сектор и ряд", "Названия секторов написаны на трибунах, номера рядов — на табличках");
    step("Найдите место", "Ряд и место указаны в билете. Проверьте их перед тем, как сесть");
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
    if (!VIS) return;
    const list = [...VIS.activities].sort((x, y) => (x.level === 2) - (y.level === 2) || x.num - y.num);
    let level = 0;
    for (const a of list) {
      const lv = a.level === 2 ? 2 : 1;
      if (lv !== level) {
        level = lv;
        const hd = document.createElement("li"); hd.className = "hdr";
        hd.textContent = lv === 1 ? "1 этаж · фойе" : "2 этаж · круговой проход";
        ol.append(hd);
      }
      const key = `a:${a.num}`;
      const li = document.createElement("li");
      const n = document.createElement("span"); n.className = "num"; n.textContent = a.num;
      const tx = document.createElement("span"); tx.textContent = a.title;
      li.append(n, tx);
      if (selected === key) li.classList.add("on");
      if (a.angle == null) li.classList.add("nomap");
      else li.addEventListener("click", () => select(key));
      ol.append(li);
    }
  }

  // точки входов: на выходах из кольца
  function buildEntrances() {
    if (!VIS) return;
    VIS.entrances.forEach(e => {
      const a = e.angle * Math.PI / 180, r = RING_R + 4.5;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, 0.6, z), new THREE.Vector3(x, 4.2, z)]),
        new THREE.LineBasicMaterial({ color: COL.lower, transparent: true }));
      FLOORS[1].add(line);
      const lab = label(e.name, { size: 34, worldH: 1.9, floor: 1, bg: "#87cee6", fg: "#0a1230" });
      lab.position.set(x, 4.9, z); FLOORS[1].add(lab);
    });
  }
  function buildFloorTitles() {
    const titles = [[1, "Поле и входы"], [2, "Нижний ярус"], [3, "Верхний ярус и ложи"]];
    titles.forEach(([f, text]) => {
      const lab = label(text, { size: 40, worldH: 2.2, floor: f, bg: "#87cee6", fg: "#0a1230" });
      const c = -(RING_R + 8) * 0.7;
      lab.position.set(c, f === 3 ? AISLE_H + 1.4 : f === 2 ? 2.2 : 1.4, c);
      FLOORS[f].add(lab);
    });
  }
  // метки активностей вокруг трибун (фойе)
  const actPins = {};
  function drawPin(c, text, bg, fg) {
    const g = c.getContext("2d"), w = c.width, r = w / 2;
    g.clearRect(0, 0, w, w);
    g.fillStyle = bg; g.beginPath(); g.arc(r, r, r - 6, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "#0a1230"; g.lineWidth = 6; g.stroke();
    g.fillStyle = fg; g.font = `600 ${Math.round(w * 0.52)}px Oswald, "Segoe UI", sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, r, r + 3);
  }
  function buildActivities() {
    if (!VIS) return;
    VIS.activities.forEach(a => {
      if (a.angle == null) return;
      const level = a.level === 2 ? 2 : 1;
      const floor = level === 2 ? 3 : 1;
      const base = level === 2 ? AISLE_H : 0.6;
      const rad = a.angle * Math.PI / 180, d = Math.min(1, Math.max(0.2, a.dist ?? 0.95)) * RING_R;
      const x = Math.cos(rad) * d, z = Math.sin(rad) * d;
      const c = document.createElement("canvas"); c.width = 128; c.height = 128;
      const tex = new THREE.CanvasTexture(c);
      const material = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false });
      material.userData.base = 1; dimmable[floor].push(material);
      const sp = new THREE.Sprite(material);
      sp.scale.set(2.1, 2.1, 1); sp.position.set(x, base + 8.4, z); sp.renderOrder = 11;
      sp.userData.paint = (bg, fg) => { drawPin(c, String(a.num), bg, fg); tex.needsUpdate = true; };
      sp.userData.paint("#ffffff", "#0a1230");
      const stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, base, z), new THREE.Vector3(x, base + 7.6, z)]),
        new THREE.LineBasicMaterial({ color: COL.lower, transparent: true }));
      FLOORS[floor].add(stem); FLOORS[floor].add(sp);
      const key = `a:${a.num}`;
      sp.userData.key = key; sp.userData.floor = floor; pickables.push(sp);
      actPins[key] = { sprite: sp, pos: new THREE.Vector3(x, base, z), floor };
    });
  }
  buildFloorTitles();

  // ---------- цикл и размер ----------
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(stage);
  camera.position.copy(HOME.p); controls.target.copy(HOME.t); controls.update();
  resize();

  function loop() {
    requestAnimationFrame(loop);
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
    controls.update();
    renderer.render(scene, camera);
  }

  // ---------- управление ----------
  document.querySelectorAll(".seg button").forEach(b => b.addEventListener("click", () => setFocus(Number(b.dataset.f))));
  $("explode").addEventListener("click", e => {
    explodeTarget = explodeTarget ? 0 : 1;
    e.currentTarget.setAttribute("aria-pressed", String(!!explodeTarget));
    e.currentTarget.textContent = explodeTarget ? "Разнести ярусы" : "Собрать ярусы";
    if (focus) setFocus(focus);
  });
  $("reset").addEventListener("click", () => { setFocus(0); select(null); });

  // ---------- загрузка ----------
  const getJSON = url => fetch(url, { cache: "no-store" }).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
  async function init() {
    loop();
    try {
      const [list, vis] = await Promise.all([getJSON("/api/matches"), getJSON("/api/visit")]);
      VIS = vis.visit;
      const m = list.matches.find(x => x.status === "on_sale") || list.matches[0] || null;
      if (m) {
        [STATE, SUM] = await Promise.all([getJSON(`/api/matches/${m.id}/state`), getJSON(`/api/matches/${m.id}/sectors`)]);
        MATCH = m;
      }
    } catch (_) { /* схема работает и без данных */ }
    buildEntrances();
    buildActivities();
    renderMatch(); renderRules(); renderActs(); renderSteps(); paint();
    const q = new URLSearchParams(location.search);
    const want = q.get("vip") || q.get("sector");
    if (want && (VIP_SECTOR[want] || LAY[want])) select(want);
  }
  if (document.fonts && document.fonts.load) document.fonts.load("600 40px Oswald").then(paint);
  init();
})();
