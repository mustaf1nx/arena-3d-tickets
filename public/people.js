// Люди для 3D-сцены: зрители на креслах (геометрии для InstancedMesh) и игроки, тренеры, судьи у скамеек.
(function () {
  "use strict";

  // цилиндр от точки a к точке b
  function segment(THREE, a, b, r0, r1, seg = 8) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length();
    const g = new THREE.CylinderGeometry(r1, r0, len, seg);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())));
    g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
    return g;
  }
  const ellipsoid = (THREE, r, sx, sy, sz, x, y, z, ws = 12, hs = 9) => { const g = new THREE.SphereGeometry(r, ws, hs); g.scale(sx, sy, sz); g.translate(x, y, z); return g; };
  const merge = (THREE, list) => THREE.BufferGeometryUtils.mergeBufferGeometries(list.map(g => g.index ? g.toNonIndexed() : g));

  // Зритель в кресле. Начало координат — пол под креслом, лицом к +z. Сиденье на высоте ~0,48 м.
  // k — доля детализации: на слабых устройствах зрители проще (с ближней дистанции почти не видно)
  function spectatorGeoms(THREE, k = 1) {
    const N = (n, min) => Math.max(min, Math.round(n * k));
    const seg = (a, b, r0, r1, s = 8) => segment(THREE, a, b, r0, r1, N(s, 6));
    const el = (r, sx, sy, sz, x, y, z, w, h) => ellipsoid(THREE, r, sx, sy, sz, x, y, z, N(w, 6), N(h, 4));
    const torso = [
      el(1, 0.19, 0.29, 0.13, 0, 0.78, -0.07, 14, 10),          // корпус
      el(1, 0.22, 0.08, 0.13, 0, 1.0, -0.08, 12, 6),            // плечи
      el(1, 0.17, 0.1, 0.14, 0, 0.55, -0.04, 12, 8),            // таз
    ];
    const armsSit = [
      seg([-0.2, 0.99, -0.08], [-0.22, 0.74, -0.02], 0.05, 0.045), seg([0.2, 0.99, -0.08], [0.22, 0.74, -0.02], 0.05, 0.045),
      seg([-0.22, 0.74, -0.02], [-0.15, 0.62, 0.24], 0.045, 0.04), seg([0.22, 0.74, -0.02], [0.15, 0.62, 0.24], 0.045, 0.04),
    ];
    const armsUp = [
      seg([-0.2, 0.99, -0.08], [-0.3, 1.26, -0.04], 0.05, 0.045), seg([0.2, 0.99, -0.08], [0.3, 1.26, -0.04], 0.05, 0.045),
      seg([-0.3, 1.26, -0.04], [-0.33, 1.53, 0.02], 0.045, 0.04), seg([0.3, 1.26, -0.04], [0.33, 1.53, 0.02], 0.045, 0.04),
    ];
    const legs = [
      seg([-0.1, 0.5, -0.02], [-0.11, 0.5, 0.36], 0.075, 0.065), seg([0.1, 0.5, -0.02], [0.11, 0.5, 0.36], 0.075, 0.065),
      seg([-0.11, 0.5, 0.36], [-0.11, 0.08, 0.42], 0.06, 0.05), seg([0.11, 0.5, 0.36], [0.11, 0.08, 0.42], 0.06, 0.05),
    ];
    const shoes = [el(1, 0.055, 0.045, 0.12, -0.11, 0.045, 0.47, 10, 6), el(1, 0.055, 0.045, 0.12, 0.11, 0.045, 0.47, 10, 6)];
    const skinSit = [
      seg([0, 1.02, -0.07], [0, 1.1, -0.06], 0.05, 0.048),       // шея
      el(1, 0.105, 0.125, 0.115, 0, 1.2, -0.05, 14, 10),        // голова
      el(1, 0.02, 0.03, 0.02, -0.105, 1.2, -0.05, 6, 5), el(1, 0.02, 0.03, 0.02, 0.105, 1.2, -0.05, 6, 5),   // уши
      el(1, 0.045, 0.035, 0.06, -0.15, 0.61, 0.28, 8, 6), el(1, 0.045, 0.035, 0.06, 0.15, 0.61, 0.28, 8, 6), // кисти
    ];
    const skinUp = skinSit.slice(0, 4).map(g => g.clone()).concat([el(1, 0.04, 0.06, 0.035, -0.335, 1.58, 0.03, 8, 6), el(1, 0.04, 0.06, 0.035, 0.335, 1.58, 0.03, 8, 6)]);
    const hairGeo = new THREE.SphereGeometry(0.118, N(14, 6), N(8, 4), 0, Math.PI * 2, 0, 1.45); hairGeo.scale(0.95, 1.05, 1.02); hairGeo.rotateX(-0.25); hairGeo.translate(0, 1.21, -0.06);
    return {
      torsoSit: merge(THREE, [...torso, ...armsSit]), torsoUp: merge(THREE, [...torso.map(g => g.clone()), ...armsUp]),
      legs: merge(THREE, [...legs, ...shoes]), skinSit: merge(THREE, skinSit), skinUp: merge(THREE, skinUp), hair: hairGeo,
    };
  }

  // Отдельный человек: игрок в форме, тренер, судья. pose: "sit" | "stand"
  function person(THREE, o = {}) {
    const M = (color, extra) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.7 }, extra));
    const shirt = M(o.shirt ?? 0x1e63d6), pants = M(o.pants ?? 0x1e63d6), skin = M(o.skin ?? 0xd9a577), hair = M(o.hair ?? 0x1a1410), sock = M(o.socks ?? 0xf2f5fb), shoe = M(o.shoes ?? 0x14161c, { roughness: 0.45 });
    const g = new THREE.Group(), sit = o.pose === "sit";
    // части одного материала склеиваются в одну сетку: у человека 6 мешей вместо ~20
    const parts = new Map();
    const add = (geo, mat) => { if (!parts.has(mat)) parts.set(mat, []); parts.get(mat).push(geo); };
    const seg = (a, b, r0, r1, mat) => add(segment(THREE, a, b, r0, r1, 10), mat);
    const el = (r, sx, sy, sz, x, y, z, mat) => add(ellipsoid(THREE, r, sx, sy, sz, x, y, z, 16, 12), mat);
    const hipY = sit ? 0.5 : 0.95;
    el(1, 0.17, 0.11, 0.13, 0, hipY + 0.02, -0.02, o.shorts ? pants : shirt);
    el(1, 0.19, 0.3, 0.13, 0, hipY + 0.28, -0.04, shirt);
    el(1, 0.22, 0.08, 0.13, 0, hipY + 0.5, -0.05, shirt);
    seg([0, hipY + 0.53, -0.04], [0, hipY + 0.62, -0.03], 0.05, 0.048, skin);
    el(1, 0.105, 0.125, 0.115, 0, hipY + 0.72, -0.02, skin);
    const hg = new THREE.SphereGeometry(0.118, 16, 10, 0, Math.PI * 2, 0, 1.4); hg.rotateX(-0.25); hg.translate(0, hipY + 0.73, -0.03); add(hg, hair);
    if (o.number !== undefined) {
      const c = document.createElement("canvas"); c.width = c.height = 64;
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.font = "bold 46px Arial"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(String(o.number), 32, 34);
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
      p.position.set(0, hipY + 0.32, -0.175); p.rotation.y = Math.PI; g.add(p);
    }
    const legMat = o.shorts ? skin : pants;
    [-1, 1].forEach(s => {
      const x = s * 0.1;
      if (sit) {
        seg([x, hipY, 0], [x, hipY, 0.4], 0.075, 0.065, o.shorts ? pants : legMat);
        seg([x, hipY, 0.4], [x, 0.1, 0.44], 0.06, 0.05, o.shorts ? sock : pants);
        el(1, 0.055, 0.045, 0.12, x, 0.045, 0.5, shoe);
        seg([s * 0.2, hipY + 0.49, -0.05], [s * 0.22, hipY + 0.25, 0.02], 0.05, 0.045, shirt);
        seg([s * 0.22, hipY + 0.25, 0.02], [s * 0.15, hipY + 0.12, 0.3], 0.045, 0.04, o.longSleeves ? shirt : skin);
        el(1, 0.045, 0.035, 0.06, s * 0.15, hipY + 0.1, 0.34, skin);
      } else {
        seg([x, hipY, 0], [x * 1.1, hipY - 0.45, 0.01], 0.075, 0.065, o.shorts ? (s ? pants : pants) : pants);
        if (o.shorts) seg([x * 1.1, hipY - 0.22, 0.01], [x * 1.1, hipY - 0.45, 0.01], 0.072, 0.066, skin);
        seg([x * 1.1, hipY - 0.45, 0.01], [x * 1.1, 0.08, 0], 0.06, 0.05, o.shorts ? sock : pants);
        el(1, 0.055, 0.045, 0.12, x * 1.1, 0.045, 0.05, shoe);
        if (o.armsCrossed) {
          seg([s * 0.2, hipY + 0.49, -0.05], [s * 0.21, hipY + 0.27, 0.06], 0.05, 0.045, shirt);
          seg([s * 0.21, hipY + 0.27, 0.06], [-s * 0.08, hipY + 0.33, 0.12], 0.045, 0.04, shirt);
        } else {
          seg([s * 0.2, hipY + 0.49, -0.05], [s * 0.24, hipY + 0.22, -0.02], 0.05, 0.045, shirt);
          seg([s * 0.24, hipY + 0.22, -0.02], [s * 0.25, hipY - 0.02, 0.03], 0.045, 0.04, o.longSleeves ? shirt : skin);
          el(1, 0.045, 0.06, 0.035, s * 0.25, hipY - 0.07, 0.04, skin);
        }
      }
    });
    for (const [mat, list] of parts) {
      const m = new THREE.Mesh(merge(THREE, list), mat);
      m.castShadow = !!o.shadows; g.add(m);
    }
    return g;
  }

  window.FCPeople = { spectatorGeoms, person };
})();
