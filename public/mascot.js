// Маскот клуба «Көксерек»: бело-голубой волк в форме клуба. Бегает по паркету, машет, прыгает,
// танцует, показывает сердечки, играет на барабане, делает сальто и отдыхает на скамейке запасных.
(function () {
  "use strict";

  // мягкая «шерсть»: светлые и тёмные штрихи, чтобы поверхность не была пластиковой
  function furTexture(THREE) {
    const c = document.createElement("canvas"); c.width = c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      const x = Math.random() * 256, y = Math.random() * 256, l = 4 + Math.random() * 8, a = -1.3 + Math.random() * 0.5;
      const v = Math.random() < 0.5 ? 255 : 205 + Math.random() * 30;
      g.strokeStyle = `rgba(${v},${v},${v},0.55)`; g.lineWidth = 1 + Math.random();
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2);
    return t;
  }
  function fabricTexture(THREE) {   // мелкая сетка спортивной ткани
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, 64, 64);
    g.fillStyle = "rgba(0,0,0,0.07)";
    for (let y = 0; y < 64; y += 4) for (let x = (y / 4) % 2 ? 2 : 0; x < 64; x += 4) g.fillRect(x, y, 2, 2);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 6);
    return t;
  }

  function create(THREE, opts = {}) {
    const scale = opts.scale || 1;
    const court = opts.court || { hx: 18, hz: 10 };     // половины размеров площадки, где он бегает
    const benches = opts.benches || [];                 // свободные места на скамейке: { x, z, y, face }
    const rand = (a, b) => a + Math.random() * (b - a);
    const fur = furTexture(THREE), fabric = fabricTexture(THREE);

    const M = (color, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.7, metalness: 0 }, o));
    const C = {
      jersey: M(0x1e63d6, { map: fabric, roughness: 0.55 }), jerseyDark: M(0x123f99, { map: fabric, roughness: 0.55 }), trim: M(0xf4f7ff, { roughness: 0.5 }),
      fur: M(0xf1f5ff, { map: fur, roughness: 0.95 }), furBlue: M(0x4a86e8, { map: fur, roughness: 0.95 }), furDark: M(0x2f62c4, { map: fur, roughness: 0.95 }),
      glove: M(0xe7efff, { roughness: 0.8 }), sole: M(0xf4f4f4, { roughness: 0.6 }), shoe: M(0x1b2448, { roughness: 0.45 }),
      sock: M(0xf2f5fb, { map: fabric, roughness: 0.8 }), black: M(0x0a0c14, { roughness: 0.25 }), shine: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      mouth: M(0x4a0f1c, { roughness: 0.6 }), tongue: M(0xe0607a, { roughness: 0.4 }), tooth: M(0xfbfbf5, { roughness: 0.3 }),
      iris: M(0x2a6fe0, { roughness: 0.2 }), chrome: M(0xd9dde6, { metalness: 0.85, roughness: 0.22 }), wood: M(0xd8b47a, { roughness: 0.5 }), drumSkin: M(0xf4f2ea, { roughness: 0.7 }),
    };
    const parts = [];
    const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parts.push(m); return m; };
    const sph = (r, ws = 24, hs = 18) => new THREE.SphereGeometry(r, ws, hs);
    const cyl = (r0, r1, h, s = 20) => new THREE.CylinderGeometry(r0, r1, h, s);
    const ell = (mat, sx, sy, sz, x, y, z) => { const m = mesh(sph(1), mat, x, y, z); m.scale.set(sx, sy, sz); return m; };
    // «капсула»: цилиндр со скруглёнными концами, ось вниз от точки крепления
    const limb = (r0, r1, len, mat) => {
      const g = new THREE.Group();
      g.add(mesh(cyl(r0, r1, len), mat, 0, -len / 2, 0));
      g.add(mesh(sph(r0, 16, 12), mat, 0, 0, 0));
      g.add(mesh(sph(r1, 16, 12), mat, 0, -len, 0));
      return g;
    };

    const root = new THREE.Group();          // положение и поворот на паркете
    const pivot = new THREE.Group();         // центр на уровне таза: прыжки, сальто, наклоны
    const body = new THREE.Group();          // сама фигура, стопы на y = 0
    pivot.position.y = 0.95; body.position.y = -0.95;
    root.add(pivot); pivot.add(body);
    root.scale.setScalar(scale);

    // мягкая тень (если в сцене нет теней)
    const shadowTex = (() => {
      const c = document.createElement("canvas"); c.width = c.height = 64;
      const g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
      gr.addColorStop(0, "rgba(0,0,0,.4)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      return new THREE.CanvasTexture(c);
    })();
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.025; root.add(shadow);

    // ---------- таз, шорты, ноги ----------
    const hips = new THREE.Group(); hips.position.y = 0.95; body.add(hips);
    hips.add(mesh(cyl(0.27, 0.31, 0.34, 28), C.jersey, 0, -0.03, 0));
    hips.add(mesh(cyl(0.272, 0.272, 0.05, 28), C.jerseyDark, 0, 0.12, 0));
    [-1, 1].forEach(s => { const st = mesh(new THREE.BoxGeometry(0.012, 0.3, 0.06), C.trim, s * 0.29, -0.04, 0); st.rotation.z = s * 0.1; hips.add(st); });
    const legs = [-1, 1].map(s => {
      const thigh = new THREE.Group(); thigh.position.set(s * 0.13, -0.12, 0);
      thigh.add(limb(0.11, 0.095, 0.36, C.furBlue));
      const shorts = mesh(cyl(0.135, 0.13, 0.16, 20), C.jersey, 0, -0.06, 0); thigh.add(shorts);
      const knee = new THREE.Group(); knee.position.y = -0.36; thigh.add(knee);
      knee.add(limb(0.09, 0.08, 0.34, C.furBlue));
      knee.add(mesh(cyl(0.092, 0.086, 0.2, 18), C.sock, 0, -0.24, 0));
      knee.add(mesh(cyl(0.094, 0.094, 0.025, 18), C.furDark, 0, -0.16, 0));
      const foot = new THREE.Group(); foot.position.y = -0.36; knee.add(foot);
      foot.add(mesh(new THREE.BoxGeometry(0.17, 0.045, 0.33), C.sole, 0, -0.055, 0.06));
      const upper = ell(C.shoe, 0.085, 0.07, 0.16, 0, -0.005, 0.055); foot.add(upper);
      for (let k = 0; k < 3; k++) foot.add(mesh(new THREE.BoxGeometry(0.08, 0.01, 0.012), C.trim, 0, 0.055 - k * 0.012, 0.08 + k * 0.035));
      hips.add(thigh);
      return { thigh, knee, foot };
    });
    // пушистый хвост
    const tail = new THREE.Group(); tail.position.set(0, -0.02, -0.27); hips.add(tail);
    const tailSegs = [];
    let parent = tail;
    [[0.075, C.furBlue], [0.09, C.furBlue], [0.095, C.furBlue], [0.085, C.furBlue], [0.065, C.fur]].forEach(([r, m], i) => {
      const seg = new THREE.Group(); seg.position.set(0, i ? 0.1 : 0, i ? -0.03 : 0); seg.rotation.x = i ? -0.18 : -0.9;
      seg.add(ell(m, r, r * 1.25, r, 0, 0.05, 0));
      parent.add(seg); parent = seg; tailSegs.push(seg);
    });

    // ---------- туловище в игровой футболке ----------
    const torso = new THREE.Group(); torso.position.y = 0.12; hips.add(torso);
    ell(C.jersey, 0.38, 0.44, 0.3, 0, 0.33, 0); torso.add(parts[parts.length - 1]);
    [-1, 1].forEach(s => { const side = ell(C.jerseyDark, 0.06, 0.34, 0.24, s * 0.33, 0.3, 0); torso.add(side); });
    const collar = mesh(new THREE.TorusGeometry(0.15, 0.025, 10, 28), C.trim, 0, 0.72, 0.02); collar.rotation.x = Math.PI / 2 - 0.15; torso.add(collar);
    [-1, 1].forEach(s => { const st = mesh(new THREE.BoxGeometry(0.035, 0.02, 0.3), C.trim, s * 0.24, 0.67, 0); st.rotation.z = s * 0.55; torso.add(st); });
    const decal = (w, h, draw) => {
      const c = document.createElement("canvas"); c.width = 256; c.height = Math.round(256 * h / w);
      draw(c.getContext("2d"), c.width, c.height);
      const t = new THREE.CanvasTexture(c);
      return mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, transparent: true }));
    };
    const front = decal(0.3, 0.13, (g, w, h) => { g.fillStyle = "#ffffff"; g.font = "bold 74px Arial"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("SEMEY", w / 2, h / 2 + 4); });
    front.position.set(0, 0.36, 0.3); torso.add(front);
    if (opts.logoUrl) {
      const logo = mesh(new THREE.CircleGeometry(0.06, 28), new THREE.MeshBasicMaterial({ map: new THREE.TextureLoader().load(opts.logoUrl), transparent: true }));
      logo.position.set(0.15, 0.53, 0.268); logo.rotation.y = 0.35; torso.add(logo);
    }
    const back = decal(0.32, 0.3, (g, w, h) => {
      g.fillStyle = "#ffffff"; g.textAlign = "center"; g.textBaseline = "middle";
      g.font = "bold 40px Arial"; g.fillText("КӨКСЕРЕК", w / 2, 40);
      g.font = "bold 150px Arial"; g.fillText("1", w / 2, h / 2 + 30);
    });
    back.position.set(0, 0.4, -0.302); back.rotation.y = Math.PI; torso.add(back);

    // ---------- руки: рукав, лапа, перчатка с пальцами ----------
    const sticks = [];
    const arms = [-1, 1].map(s => {
      const shoulder = new THREE.Group(); shoulder.position.set(s * 0.37, 0.58, 0);
      shoulder.add(limb(0.105, 0.09, 0.27, C.jersey));
      shoulder.add(mesh(cyl(0.097, 0.097, 0.03, 18), C.trim, 0, -0.25, 0));
      const elbow = new THREE.Group(); elbow.position.y = -0.29; shoulder.add(elbow);
      elbow.add(limb(0.085, 0.078, 0.26, C.furBlue));
      const hand = new THREE.Group(); hand.position.y = -0.3; elbow.add(hand);
      hand.add(ell(C.glove, 0.1, 0.09, 0.075, 0, -0.02, 0));
      for (let f = 0; f < 4; f++) {
        const fx = -0.06 + f * 0.04, fing = new THREE.Group(); fing.position.set(fx, -0.08, 0.01); fing.rotation.x = 0.35;
        fing.add(mesh(cyl(0.022, 0.02, 0.07, 10), C.glove, 0, -0.035, 0)); fing.add(mesh(sph(0.021, 10, 8), C.glove, 0, -0.07, 0));
        hand.add(fing);
      }
      const thumb = new THREE.Group(); thumb.position.set(-s * 0.075, -0.03, 0.04); thumb.rotation.set(0.6, 0, -s * 0.8);
      thumb.add(mesh(cyl(0.024, 0.021, 0.07, 10), C.glove, 0, -0.035, 0)); thumb.add(mesh(sph(0.022, 10, 8), C.glove, 0, -0.07, 0));
      hand.add(thumb);
      const stick = mesh(cyl(0.012, 0.016, 0.42, 8), C.wood, 0, -0.06, 0.2); stick.rotation.x = Math.PI / 2 - 0.4; stick.visible = false;
      hand.add(stick); sticks.push(stick);
      torso.add(shoulder);
      return { shoulder, elbow, hand };
    });

    // ---------- голова волка ----------
    const head = new THREE.Group(); head.position.set(0, 0.98, 0.02); head.scale.setScalar(1.15); torso.add(head);
    head.add(mesh(cyl(0.12, 0.14, 0.14, 20), C.fur, 0, -0.27, -0.02));                 // шея
    const skull = ell(C.fur, 0.34, 0.32, 0.32, 0, 0, 0); head.add(skull);
    const crown = new THREE.Mesh(new THREE.SphereGeometry(0.352, 32, 16, 0, Math.PI * 2, 0, 1.0), C.furBlue); crown.scale.set(1, 0.92, 0.95); crown.rotation.x = -0.45; parts.push(crown); head.add(crown);
    // голубая «маска» вокруг глаз и полоса на лбу, как у костюма
    [-1, 1].forEach(s => { const patch = ell(C.furBlue, 0.13, 0.11, 0.08, s * 0.13, 0.08, 0.24); patch.rotation.z = -s * 0.4; head.add(patch); });
    const stripe = ell(C.furBlue, 0.05, 0.12, 0.06, 0, 0.18, 0.27); stripe.rotation.x = -0.4; head.add(stripe);
    [-1, 1].forEach(s => {   // пушистые щёки
      for (let k = 0; k < 3; k++) { const tuft = mesh(new THREE.ConeGeometry(0.05, 0.16, 8), C.fur, s * (0.3 + k * 0.01), -0.08 - k * 0.05, 0.02); tuft.rotation.z = -s * (1.9 - k * 0.15); head.add(tuft); }
    });
    // морда, нос, пасть
    const snout = ell(C.fur, 0.16, 0.12, 0.27, 0, -0.1, 0.33); snout.rotation.x = 0.12; head.add(snout);
    const bridge = ell(C.furBlue, 0.085, 0.065, 0.2, 0, -0.01, 0.34); bridge.rotation.x = 0.25; head.add(bridge);
    const nose = ell(C.black, 0.068, 0.05, 0.05, 0, -0.045, 0.59); head.add(nose);
    head.add(mesh(sph(0.012, 8, 6), C.shine, 0.02, -0.025, 0.635));
    const mouth = mesh(new THREE.SphereGeometry(0.14, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), C.mouth, 0, -0.17, 0.38);
    mouth.scale.set(1, 0.5, 0.78); head.add(mouth);
    const tongue = ell(C.tongue, 0.07, 0.025, 0.09, 0, -0.215, 0.43); head.add(tongue);
    for (let k = -3; k <= 3; k++) head.add(mesh(new THREE.BoxGeometry(0.022, 0.025, 0.012), C.tooth, k * 0.026, -0.172, 0.5 - Math.abs(k) * 0.012));
    [-1, 1].forEach(s => { const fang = mesh(new THREE.ConeGeometry(0.022, 0.07, 8), C.tooth, s * 0.075, -0.2, 0.46); fang.rotation.x = Math.PI; head.add(fang); });
    const jaw = ell(C.fur, 0.13, 0.05, 0.2, 0, -0.245, 0.33); head.add(jaw);
    // глаза с веками
    const lids = [];
    [-1, 1].forEach(s => {
      const e = new THREE.Group(); e.position.set(s * 0.12, 0.075, 0.27);
      e.add(ell(C.trim, 0.078, 0.068, 0.045, 0, 0, 0));
      e.add(ell(C.iris, 0.045, 0.045, 0.02, 0, -0.005, 0.032));
      e.add(ell(C.black, 0.024, 0.024, 0.012, 0, -0.005, 0.046));
      e.add(mesh(sph(0.009, 8, 6), C.shine, 0.012, 0.012, 0.055));
      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.082, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), C.furBlue); lid.scale.set(1, 0.25, 0.62); lid.position.y = 0.01; parts.push(lid);
      e.add(lid); lids.push(lid);
      const brow = mesh(new THREE.BoxGeometry(0.13, 0.032, 0.045), C.furDark, 0, 0.085, 0.03); brow.rotation.z = -s * 0.35; e.add(brow);
      head.add(e);
    });
    // уши
    [-1, 1].forEach(s => {
      const ear = new THREE.Group(); ear.position.set(s * 0.17, 0.27, -0.02); ear.rotation.z = -s * 0.2;
      const outer = mesh(new THREE.ConeGeometry(0.12, 0.36, 4), C.furBlue, 0, 0.16, 0); outer.rotation.y = Math.PI / 4; outer.scale.z = 0.55; ear.add(outer);
      const inner = mesh(new THREE.ConeGeometry(0.075, 0.25, 4), C.fur, 0, 0.13, 0.035); inner.rotation.y = Math.PI / 4; inner.scale.z = 0.4; ear.add(inner);
      const tuft = mesh(new THREE.ConeGeometry(0.03, 0.08, 6), C.fur, 0, 0.36, 0); ear.add(tuft);
      head.add(ear);
    });

    // барабан (появляется, когда маскот играет)
    const drum = new THREE.Group(); drum.position.set(0, 0.8, 0.4); drum.visible = false; body.add(drum);
    drum.add(mesh(cyl(0.23, 0.23, 0.17, 32), C.chrome));
    drum.add(mesh(cyl(0.225, 0.225, 0.012, 32), C.drumSkin, 0, 0.09, 0));
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; drum.add(mesh(new THREE.BoxGeometry(0.012, 0.15, 0.012), C.trim, Math.cos(a) * 0.235, 0, Math.sin(a) * 0.235)); }
    const strap = mesh(new THREE.TorusGeometry(0.42, 0.015, 6, 40, Math.PI), C.black, 0, 0.42, -0.1); strap.rotation.set(0, 0, 0); drum.add(strap);

    if (opts.shadows) parts.forEach(m => { m.castShadow = true; });
    if (opts.shadows) shadow.visible = false;

    // сердечки
    const heartTex = (() => {
      const c = document.createElement("canvas"); c.width = c.height = 64;
      const g = c.getContext("2d"); g.fillStyle = "#ff4f7a";
      g.beginPath(); g.moveTo(32, 56); g.bezierCurveTo(4, 36, 6, 10, 22, 10); g.bezierCurveTo(29, 10, 32, 16, 32, 20);
      g.bezierCurveTo(32, 16, 35, 10, 42, 10); g.bezierCurveTo(58, 10, 60, 36, 32, 56); g.fill();
      return new THREE.CanvasTexture(c);
    })();
    const hearts = Array.from({ length: 12 }, () => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: heartTex, transparent: true, depthWrite: false }));
      s.visible = false; s.userData.life = 0; root.add(s); return s;
    });
    let heartTimer = 0;
    function emitHeart() {
      const h = hearts.find(x => !x.visible); if (!h) return;
      h.visible = true; h.userData.life = 0; h.userData.vx = rand(-0.3, 0.3);
      h.position.set(rand(-0.2, 0.2), 2.2, 0.2);
    }

    // ---------- поведение ----------
    const st = { x: rand(-court.hx * 0.5, court.hx * 0.5), z: rand(-court.hz * 0.5, court.hz * 0.5), yaw: 0, action: "idle", t: 0, dur: 1, target: null, after: null, count: 0, phase: 0, seat: null };
    const SHOWS = [["wave", 3, 3], ["jump", 2.4, 2], ["dance", 4, 3], ["heart", 3.5, 3], ["drum", 4.5, 2], ["flip", 1.3, 1.5], ["spin", 1.8, 1]];
    function pickShow() {
      const total = SHOWS.reduce((a, s) => a + s[2], 0);
      let r = Math.random() * total;
      for (const s of SHOWS) { r -= s[2]; if (r <= 0) return s; }
      return SHOWS[0];
    }
    function start(action, dur) { st.action = action; st.t = 0; st.dur = dur; }
    function runTo(x, z, after) { st.target = { x, z }; st.after = after; start("run", 99); }
    function next() {
      st.count++;
      if (benches.length && st.count % 6 === 0) {
        const seat = benches[Math.floor(Math.random() * benches.length)];
        const ax = seat.x + Math.sin(seat.face) * 1.0, az = seat.z + Math.cos(seat.face) * 1.0;
        runTo(ax, az, () => { st.seat = seat; start("sit", rand(7, 11)); });
        return;
      }
      runTo(rand(-court.hx, court.hx), rand(-court.hz, court.hz), () => { const [a, d] = pickShow(); start(a, d); });
    }
    let camera = null;
    const turn = (a, b, k) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * k; };
    const faceCamera = () => { if (camera) st.yaw = turn(st.yaw, Math.atan2(camera.position.x - root.position.x, camera.position.z - root.position.z), 0.12); };

    function resetPose() {
      pivot.position.set(0, 0.95, 0); pivot.rotation.set(0, 0, 0);
      torso.rotation.set(0, 0, 0); head.rotation.set(0, 0, 0);
      legs.forEach(l => { l.thigh.rotation.set(0, 0, 0); l.knee.rotation.set(0, 0, 0); l.foot.rotation.set(0, 0, 0); });
      arms.forEach((a, i) => { a.shoulder.rotation.set(0, 0, i ? 0.12 : -0.12); a.elbow.rotation.set(-0.25, 0, 0); a.hand.rotation.set(0, 0, 0); });
      drum.visible = false; sticks.forEach(s => (s.visible = false)); shadow.scale.setScalar(1);
      if (!opts.shadows) shadow.visible = true;
    }
    // руки: R — правая (−x), L — левая (+x). Подъём в сторону: правая −z, левая +z
    const [R, L] = arms;

    function update(dt, time, cam) {
      camera = cam || camera;
      dt = Math.min(dt, 0.05);
      st.t += dt;
      resetPose();
      const T = time;
      switch (st.action) {
        case "idle":
          pivot.position.y = 0.95 + Math.sin(T * 2) * 0.01;
          if (st.t > 0.6) next();
          break;
        case "run": {
          const dx = st.target.x - st.x, dz = st.target.z - st.z, d = Math.hypot(dx, dz);
          st.yaw = turn(st.yaw, Math.atan2(dx, dz), 0.15);
          st.phase += dt * 11;
          if (d < 0.15) { const a = st.after; st.after = null; if (a) a(); else start("idle", 1); break; }
          const k = Math.min(1, 3.0 * dt / d);
          st.x += dx * k; st.z += dz * k;
          const s = Math.sin(st.phase);
          legs.forEach((l, i) => {
            const v = i ? -s : s;
            l.thigh.rotation.x = -v * 0.75;
            l.knee.rotation.x = 0.25 + Math.max(0, v) * 1.25;
            l.foot.rotation.x = -0.2;
          });
          R.shoulder.rotation.x = s * 0.8; L.shoulder.rotation.x = -s * 0.8;
          R.elbow.rotation.x = L.elbow.rotation.x = -1.3;
          pivot.position.y = 0.93 + Math.abs(Math.cos(st.phase)) * 0.07;
          torso.rotation.x = 0.16; head.rotation.x = -0.12;
          break;
        }
        case "wave":
          faceCamera();
          L.shoulder.rotation.z = 2.5; L.elbow.rotation.z = 0.5 + Math.sin(T * 10) * 0.45; L.elbow.rotation.x = 0;
          head.rotation.z = Math.sin(T * 5) * 0.12;
          break;
        case "jump": {
          faceCamera();
          const p = (st.t * 1.25) % 1;
          const air = Math.max(0, Math.sin(p * Math.PI));
          const crouch = p < 0.15 ? 1 - p / 0.15 : 0;
          pivot.position.y = 0.95 + air * 0.75 - crouch * 0.18;
          legs.forEach(l => { l.thigh.rotation.x = -crouch * 0.8 - air * 0.3; l.knee.rotation.x = crouch * 1.4 + air * 0.6; });
          R.shoulder.rotation.z = -2.7 * air - 0.2; L.shoulder.rotation.z = 2.7 * air + 0.2;
          R.elbow.rotation.x = L.elbow.rotation.x = -0.2;
          shadow.scale.setScalar(1 - air * 0.4);
          break;
        }
        case "dance": {
          faceCamera();
          const b = Math.sin(T * 7);
          pivot.rotation.z = b * 0.12;
          pivot.position.y = 0.95 - Math.abs(b) * 0.09;
          R.shoulder.rotation.z = -1.5 - b * 0.9; L.shoulder.rotation.z = 1.5 - b * 0.9;
          R.elbow.rotation.z = -0.6; L.elbow.rotation.z = 0.6; R.elbow.rotation.x = L.elbow.rotation.x = 0;
          legs[0].thigh.rotation.x = -Math.max(0, b) * 0.7; legs[0].knee.rotation.x = Math.max(0, b) * 1.2;
          legs[1].thigh.rotation.x = -Math.max(0, -b) * 0.7; legs[1].knee.rotation.x = Math.max(0, -b) * 1.2;
          head.rotation.z = Math.sin(T * 7 + 1) * 0.2;
          break;
        }
        case "heart":
          faceCamera();
          R.shoulder.rotation.z = -2.75; L.shoulder.rotation.z = 2.75;
          R.elbow.rotation.set(0, 0, -1.15); L.elbow.rotation.set(0, 0, 1.15);
          head.rotation.z = Math.sin(T * 3) * 0.1;
          heartTimer -= dt; if (heartTimer <= 0) { emitHeart(); heartTimer = 0.28; }
          break;
        case "drum": {
          faceCamera();
          drum.visible = true; sticks.forEach(s => (s.visible = true));
          const b = Math.sin(T * 18);
          R.shoulder.rotation.x = -0.35 + b * 0.25; L.shoulder.rotation.x = -0.35 - b * 0.25;
          R.shoulder.rotation.z = -0.25; L.shoulder.rotation.z = 0.25;
          R.elbow.rotation.x = -1.25 + b * 0.3; L.elbow.rotation.x = -1.25 - b * 0.3;
          head.rotation.x = Math.sin(T * 9) * 0.12;
          break;
        }
        case "flip": {
          const p = Math.min(1, st.t / st.dur), air = Math.sin(p * Math.PI);
          pivot.rotation.x = -p * Math.PI * 2;
          pivot.position.y = 0.95 + air * 1.1;
          R.shoulder.rotation.z = -2.4; L.shoulder.rotation.z = 2.4;
          legs.forEach(l => { l.thigh.rotation.x = -air * 1.5; l.knee.rotation.x = air * 1.9; });
          shadow.scale.setScalar(1 - air * 0.5);
          break;
        }
        case "spin":
          st.yaw += dt * 9;
          R.shoulder.rotation.z = -1.5; L.shoulder.rotation.z = 1.5; R.elbow.rotation.x = L.elbow.rotation.x = 0;
          break;
        case "sit": {
          const seat = st.seat;
          st.x = seat.x; st.z = seat.z; st.yaw = seat.face;
          pivot.position.y = (seat.y || 0.45) / scale + 0.12;
          legs.forEach(l => { l.thigh.rotation.x = -1.5; l.knee.rotation.x = 1.5; });
          torso.rotation.x = -0.06;
          const c = Math.floor(st.t / 2.5) % 3;
          if (c === 1) { L.shoulder.rotation.z = 2.5; L.elbow.rotation.set(0, 0, 0.5 + Math.sin(T * 10) * 0.45); }
          else if (c === 2) { R.shoulder.rotation.z = -2.75; L.shoulder.rotation.z = 2.75; R.elbow.rotation.set(0, 0, -1.15); L.elbow.rotation.set(0, 0, 1.15); heartTimer -= dt; if (heartTimer <= 0) { emitHeart(); heartTimer = 0.4; } }
          else { R.shoulder.rotation.x = L.shoulder.rotation.x = -0.6; R.elbow.rotation.x = L.elbow.rotation.x = -0.9; head.rotation.y = Math.sin(T * 0.8) * 0.5; }
          shadow.visible = false;
          if (st.t > st.dur) { st.seat = null; start("idle", 0.6); }
          break;
        }
      }
      if (st.action !== "run" && st.action !== "sit" && st.action !== "idle" && st.t > st.dur) start("idle", 0.6);

      // хвост покачивается
      tailSegs.forEach((s, i) => { s.rotation.z = Math.sin(T * (st.action === "run" ? 9 : 3) - i * 0.6) * 0.18; });
      // сердечки поднимаются и тают
      hearts.forEach(h => {
        if (!h.visible) return;
        h.userData.life += dt;
        const k = h.userData.life / 1.6;
        if (k >= 1) { h.visible = false; return; }
        h.position.y += dt * 0.9; h.position.x += h.userData.vx * dt;
        h.scale.setScalar(0.25 + k * 0.25);
        h.material.opacity = 1 - k;
      });
      // моргание веками
      const blink = (T % 3.4) < 0.14;
      lids.forEach(l => { l.scale.y = blink ? 1.0 : 0.25; l.position.y = blink ? -0.02 : 0.01; });

      root.position.x = st.x; root.position.z = st.z;
      root.rotation.y = st.yaw;
    }

    return { group: root, update };
  }

  window.FCMascot = { create };
})();
