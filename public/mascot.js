// Маскот клуба «Көксерек»: бело-голубой волк в форме клуба. Бегает по паркету, машет, прыгает,
// танцует, показывает сердечки, играет на барабане и иногда отдыхает на скамейке запасных.
(function () {
  "use strict";

  function create(THREE, opts = {}) {
    const scale = opts.scale || 1;
    const court = opts.court || { hx: 18, hz: 10 };     // половины размеров площадки, где он бегает
    const benches = opts.benches || [];                 // места на скамейке: { x, z, y, face }
    const rand = (a, b) => a + Math.random() * (b - a);

    const M = (color, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.65, metalness: 0 }, o));
    const C = {
      jersey: M(0x1e63d6), jerseyDark: M(0x163f96), white: M(0xf2f6ff), fur: M(0xe8f0ff), furBlue: M(0x3f7fe6),
      glove: M(0xdbe7ff), shoe: M(0x1b2240), black: M(0x0c0f1a, { roughness: 0.3 }), mouth: M(0x5a1424), iris: M(0x2a6fe0, { roughness: 0.3 }),
      chrome: M(0xd9dde6, { metalness: 0.8, roughness: 0.25 }), wood: M(0xd8b47a),
    };
    const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = false; return m; };
    const sph = (r, ws = 18, hs = 14) => new THREE.SphereGeometry(r, ws, hs);
    const cyl = (r0, r1, h, s = 14) => new THREE.CylinderGeometry(r0, r1, h, s);

    const root = new THREE.Group();          // положение и поворот на паркете
    const pivot = new THREE.Group();         // центр на уровне таза: прыжки, сальто, наклоны
    const body = new THREE.Group();          // сама фигура, стопы на y = 0
    pivot.position.y = 0.95; body.position.y = -0.95;
    root.add(pivot); pivot.add(body);
    root.scale.setScalar(scale);

    // тень
    const shadowTex = (() => {
      const c = document.createElement("canvas"); c.width = c.height = 64;
      const g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
      gr.addColorStop(0, "rgba(0,0,0,.45)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      return new THREE.CanvasTexture(c);
    })();
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.02; root.add(shadow);

    // таз, шорты, ноги
    const hips = new THREE.Group(); hips.position.y = 0.95; body.add(hips);
    hips.add(mesh(cyl(0.27, 0.3, 0.32), C.jersey, 0, -0.02, 0));
    const legs = [-1, 1].map(s => {
      const g = new THREE.Group(); g.position.set(s * 0.13, -0.12, 0);
      g.add(mesh(cyl(0.1, 0.09, 0.62), C.furBlue, 0, -0.33, 0));
      g.add(mesh(cyl(0.1, 0.1, 0.06), C.white, 0, -0.62, 0));
      const shoe = mesh(new THREE.BoxGeometry(0.17, 0.12, 0.32), C.shoe, 0, -0.74, 0.06); g.add(shoe);
      hips.add(g); return g;
    });
    // хвост
    const tail = new THREE.Group(); tail.position.set(0, 0.02, -0.26); tail.rotation.x = -0.9; hips.add(tail);
    tail.add(mesh(new THREE.ConeGeometry(0.11, 0.45, 12), C.furBlue, 0, 0.22, 0));
    tail.add(mesh(new THREE.ConeGeometry(0.06, 0.16, 12), C.fur, 0, 0.47, 0));

    // туловище в игровой футболке
    const torso = new THREE.Group(); torso.position.y = 0.12; hips.add(torso);
    const chest = mesh(sph(1, 22, 16), C.jersey, 0, 0.32, 0); chest.scale.set(0.37, 0.43, 0.29); torso.add(chest);
    [-1, 1].forEach(s => { const st = mesh(new THREE.BoxGeometry(0.03, 0.02, 0.3), C.white, s * 0.24, 0.66, 0); st.rotation.z = s * 0.55; torso.add(st); });
    const decal = (w, h, draw) => {
      const c = document.createElement("canvas"); c.width = 256; c.height = Math.round(256 * h / w);
      draw(c.getContext("2d"), c.width, c.height);
      const t = new THREE.CanvasTexture(c);
      return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, transparent: true }));
    };
    const front = decal(0.3, 0.16, (g, w, h) => {
      g.fillStyle = "#ffffff"; g.font = "bold 70px Arial"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("SEMEY", w / 2, h / 2 + 4);
    });
    front.position.set(0, 0.36, 0.292); torso.add(front);
    if (opts.logoUrl) {
      const logo = new THREE.Mesh(new THREE.CircleGeometry(0.06, 24), new THREE.MeshBasicMaterial({ map: new THREE.TextureLoader().load(opts.logoUrl), transparent: true }));
      logo.position.set(0.15, 0.53, 0.262); logo.rotation.y = 0.35; torso.add(logo);
    }
    const back = decal(0.32, 0.3, (g, w, h) => {
      g.fillStyle = "#ffffff"; g.textAlign = "center"; g.textBaseline = "middle";
      g.font = "bold 40px Arial"; g.fillText("КӨКСЕРЕК", w / 2, 40);
      g.font = "bold 150px Arial"; g.fillText("1", w / 2, h / 2 + 30);
    });
    back.position.set(0, 0.4, -0.292); back.rotation.y = Math.PI; torso.add(back);

    // руки: рукав, лапа, перчатка; палочка для барабана в руке
    const sticks = [];
    const arms = [-1, 1].map(s => {
      const g = new THREE.Group(); g.position.set(s * 0.36, 0.56, 0);
      g.add(mesh(cyl(0.1, 0.09, 0.28), C.jersey, 0, -0.12, 0));
      g.add(mesh(cyl(0.085, 0.08, 0.3), C.furBlue, 0, -0.4, 0));
      g.add(mesh(sph(0.12), C.glove, 0, -0.6, 0.02));
      const stick = mesh(cyl(0.012, 0.016, 0.42, 6), C.wood, 0, -0.62, 0.18); stick.rotation.x = Math.PI / 2 - 0.4; stick.visible = false;
      g.add(stick); sticks.push(stick);
      torso.add(g); return g;
    });

    // голова волка
    const head = new THREE.Group(); head.position.set(0, 0.98, 0.02); head.scale.setScalar(1.15); torso.add(head);
    const skull = mesh(sph(0.34, 24, 18), C.fur, 0, 0, 0); skull.scale.set(1, 0.95, 0.95); head.add(skull);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.352, 24, 12, 0, Math.PI * 2, 0, 1.05), C.furBlue); cap.scale.set(1, 0.95, 0.95); cap.rotation.x = -0.35; head.add(cap);
    [-1, 1].forEach(s => { const cheek = mesh(sph(0.15), C.furBlue, s * 0.27, -0.02, -0.05); cheek.scale.set(0.6, 1, 1); head.add(cheek); });
    // вытянутая волчья морда с открытой улыбкой и клыками
    const snout = mesh(sph(1, 20, 14), C.fur, 0, -0.1, 0.33); snout.scale.set(0.16, 0.12, 0.27); snout.rotation.x = 0.12; head.add(snout);
    const bridge = mesh(sph(1, 16, 12), C.furBlue, 0, -0.01, 0.33); bridge.scale.set(0.09, 0.07, 0.2); bridge.rotation.x = 0.25; head.add(bridge);
    head.add(mesh(sph(0.06), C.black, 0, -0.05, 0.59));
    const mouth = mesh(new THREE.SphereGeometry(0.14, 18, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), C.mouth, 0, -0.17, 0.38);
    mouth.scale.set(1, 0.5, 0.75); head.add(mouth);
    const jaw = mesh(sph(1, 16, 10), C.fur, 0, -0.24, 0.33); jaw.scale.set(0.13, 0.05, 0.2); head.add(jaw);
    [-1, 1].forEach(s => { const fang = mesh(new THREE.ConeGeometry(0.022, 0.07, 6), C.white, s * 0.07, -0.2, 0.47); fang.rotation.x = Math.PI; head.add(fang); });
    const eyes = [-1, 1].map(s => {
      const e = new THREE.Group(); e.position.set(s * 0.12, 0.07, 0.27);
      const w = mesh(sph(0.075), C.white); w.scale.set(1, 0.85, 0.6); e.add(w);
      e.add(mesh(sph(0.042), C.iris, 0.0, -0.005, 0.03));
      e.add(mesh(sph(0.022), C.black, 0.0, -0.005, 0.055));
      const brow = mesh(new THREE.BoxGeometry(0.13, 0.03, 0.04), C.furBlue, 0, 0.075, 0.03); brow.rotation.z = -s * 0.35; e.add(brow);
      head.add(e); return e;
    });
    [-1, 1].forEach(s => {
      const ear = new THREE.Group(); ear.position.set(s * 0.17, 0.27, -0.02); ear.rotation.z = -s * 0.2;
      const outer = mesh(new THREE.ConeGeometry(0.12, 0.36, 3), C.furBlue, 0, 0.16, 0); outer.rotation.y = Math.PI / 6; ear.add(outer);
      const inner = mesh(new THREE.ConeGeometry(0.065, 0.24, 3), C.fur, 0, 0.13, 0.05); inner.rotation.y = Math.PI / 6; ear.add(inner);
      head.add(ear);
    });

    // барабан (появляется, когда маскот играет)
    const drum = new THREE.Group(); drum.position.set(0, 0.78, 0.38); drum.visible = false; body.add(drum);
    drum.add(mesh(cyl(0.22, 0.22, 0.16, 24), C.chrome));
    drum.add(mesh(cyl(0.215, 0.215, 0.012, 24), C.white, 0, 0.085, 0));

    // сердечки
    const heartTex = (() => {
      const c = document.createElement("canvas"); c.width = c.height = 64;
      const g = c.getContext("2d"); g.fillStyle = "#ff4f7a";
      g.beginPath(); g.moveTo(32, 56); g.bezierCurveTo(4, 36, 6, 10, 22, 10); g.bezierCurveTo(29, 10, 32, 16, 32, 20);
      g.bezierCurveTo(32, 16, 35, 10, 42, 10); g.bezierCurveTo(58, 10, 60, 36, 32, 56); g.fill();
      return new THREE.CanvasTexture(c);
    })();
    const hearts = Array.from({ length: 10 }, () => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: heartTex, transparent: true, depthWrite: false }));
      s.visible = false; s.userData.life = 0; root.add(s); return s;
    });
    let heartTimer = 0;
    function emitHeart() {
      const h = hearts.find(x => !x.visible); if (!h) return;
      h.visible = true; h.userData.life = 0; h.userData.vx = rand(-0.3, 0.3);
      h.position.set(rand(-0.2, 0.2), 2.1, 0.2);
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
        const ax = seat.x + Math.sin(seat.face) * 1.2, az = seat.z + Math.cos(seat.face) * 1.2;
        runTo(ax, az, () => { st.seat = seat; start("sit", rand(7, 11)); });
        return;
      }
      runTo(rand(-court.hx, court.hx), rand(-court.hz, court.hz), () => { const [a, d] = pickShow(); start(a, d); });
    }
    let camera = null;
    const faceCamera = () => {
      if (!camera) return;
      const dx = camera.position.x - root.position.x, dz = camera.position.z - root.position.z;
      st.yaw = turn(st.yaw, Math.atan2(dx, dz), 0.12);
    };
    const turn = (a, b, k) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * k; };

    function resetPose() {
      pivot.position.y = 0.95; pivot.rotation.set(0, 0, 0);
      hips.position.y = 0.95; hips.rotation.set(0, 0, 0); torso.rotation.set(0, 0, 0); head.rotation.set(0, 0, 0);
      legs.forEach(l => l.rotation.set(0, 0, 0)); arms.forEach(a => a.rotation.set(0, 0, 0));
      drum.visible = false; sticks.forEach(s => (s.visible = false)); shadow.visible = true;
    }

    function update(dt, time, cam) {
      camera = cam || camera;
      dt = Math.min(dt, 0.05);
      st.t += dt;
      resetPose();
      const T = time;
      switch (st.action) {
        case "idle":
          arms[0].rotation.z = -0.15; arms[1].rotation.z = 0.15; pivot.position.y = 0.95 + Math.sin(T * 2) * 0.01;
          if (st.t > 0.6) next();
          break;
        case "run": {
          const dx = st.target.x - st.x, dz = st.target.z - st.z, d = Math.hypot(dx, dz);
          const speed = 3.0;
          st.yaw = turn(st.yaw, Math.atan2(dx, dz), 0.15);
          st.phase += dt * 11;
          if (d < 0.15) { const a = st.after; st.after = null; if (a) a(); else start("idle", 1); break; }
          const k = Math.min(1, speed * dt / d);
          st.x += dx * k; st.z += dz * k;
          const s = Math.sin(st.phase);
          legs[0].rotation.x = s * 0.85; legs[1].rotation.x = -s * 0.85;
          arms[0].rotation.x = -s * 0.8; arms[1].rotation.x = s * 0.8;
          arms[0].rotation.z = -0.2; arms[1].rotation.z = 0.2;
          pivot.position.y = 0.95 + Math.abs(Math.cos(st.phase)) * 0.07;
          torso.rotation.x = 0.15; head.rotation.x = -0.1;
          break;
        }
        case "wave":
          faceCamera();
          arms[1].rotation.z = 2.6 + Math.sin(T * 10) * 0.35;
          arms[0].rotation.z = -0.2; head.rotation.z = Math.sin(T * 5) * 0.12;
          break;
        case "jump": {
          faceCamera();
          const p = (st.t * 1.25) % 1;
          const h = Math.max(0, Math.sin(p * Math.PI));
          pivot.position.y = 0.95 + h * 0.75;
          arms[0].rotation.z = -2.7 * h - 0.2; arms[1].rotation.z = 2.7 * h + 0.2;
          legs[0].rotation.z = 0.25 * h; legs[1].rotation.z = -0.25 * h;
          shadow.scale.setScalar(1 - h * 0.4);
          break;
        }
        case "dance":
          faceCamera();
          pivot.rotation.z = Math.sin(T * 7) * 0.14;
          pivot.position.y = 0.95 - Math.abs(Math.sin(T * 7)) * 0.08;
          arms[0].rotation.z = -1.6 - Math.sin(T * 7) * 0.8; arms[1].rotation.z = 1.6 - Math.sin(T * 7) * 0.8;
          legs[0].rotation.x = Math.max(0, Math.sin(T * 7)) * 0.6; legs[1].rotation.x = Math.max(0, -Math.sin(T * 7)) * 0.6;
          head.rotation.z = Math.sin(T * 7 + 1) * 0.2;
          break;
        case "heart":
          faceCamera();
          arms[0].rotation.z = -2.5; arms[1].rotation.z = 2.5;
          arms[0].rotation.x = -0.25; arms[1].rotation.x = -0.25;
          head.rotation.z = Math.sin(T * 3) * 0.1;
          heartTimer -= dt; if (heartTimer <= 0) { emitHeart(); heartTimer = 0.28; }
          break;
        case "drum": {
          faceCamera();
          drum.visible = true; sticks.forEach(s => (s.visible = true));
          const b = Math.sin(T * 18);
          arms[0].rotation.x = -0.9 + b * 0.35; arms[1].rotation.x = -0.9 - b * 0.35;
          arms[0].rotation.z = 0.35; arms[1].rotation.z = -0.35;
          head.rotation.x = Math.sin(T * 9) * 0.12;
          break;
        }
        case "flip": {
          const p = Math.min(1, st.t / st.dur);
          pivot.rotation.x = -p * Math.PI * 2;
          pivot.position.y = 0.95 + Math.sin(p * Math.PI) * 1.1;
          arms[0].rotation.z = -2.4; arms[1].rotation.z = 2.4;
          legs[0].rotation.x = legs[1].rotation.x = -Math.sin(p * Math.PI) * 1.2;
          shadow.scale.setScalar(1 - Math.sin(p * Math.PI) * 0.5);
          break;
        }
        case "spin":
          st.yaw += dt * 9;
          arms[0].rotation.z = -1.5; arms[1].rotation.z = 1.5;
          break;
        case "sit": {
          const seat = st.seat;
          st.x = seat.x; st.z = seat.z; st.yaw = seat.face;
          const seatY = (seat.y || 0.45) / scale;
          pivot.position.y = seatY + 0.05;
          legs[0].rotation.x = legs[1].rotation.x = -1.45;
          torso.rotation.x = -0.08;
          const c = Math.floor(st.t / 2.5) % 3;
          if (c === 1) { arms[1].rotation.z = 2.5 + Math.sin(T * 10) * 0.35; }
          else if (c === 2) { arms[0].rotation.z = -2.5; arms[1].rotation.z = 2.5; heartTimer -= dt; if (heartTimer <= 0) { emitHeart(); heartTimer = 0.4; } }
          else { arms[0].rotation.x = -0.5; arms[1].rotation.x = -0.5; head.rotation.y = Math.sin(T * 0.8) * 0.5; }
          shadow.visible = false;
          if (st.t > st.dur) { st.seat = null; start("idle", 0.6); }
          break;
        }
      }
      if (st.action !== "run" && st.action !== "sit" && st.action !== "idle" && st.t > st.dur) start("idle", 0.6);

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

      // моргание
      const blink = (T % 3.4) < 0.12 ? 0.1 : 1;
      eyes.forEach(e => (e.scale.y = blink));

      root.position.x = st.x; root.position.z = st.z;
      root.rotation.y = st.yaw;
    }

    return { group: root, update };
  }

  window.FCMascot = { create };
})();
