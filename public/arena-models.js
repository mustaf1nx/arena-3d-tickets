// Простые 3D-модели активностей для схемы арены: машина, фаншоп, ёлка, кикер, мини-поле и т. д.
// build(THREE, kind, M) возвращает группу; стоит на y = 0, размер 2–6 м. M(color, opts) создаёт материал.
(function () {
  "use strict";
  const BLUE = 0x1e63d6, SKY = 0x87cee6, GOLD = 0xf0c179, WHITE = 0xf2f5fb, DARK = 0x1b2240, RED = 0xe3404f, GREEN = 0x2f9e57;

  function build(THREE, kind, M) {
    const g = new THREE.Group();
    const box = (w, h, d, color, x = 0, y = 0, z = 0, o) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M(color, o)); m.position.set(x, y + h / 2, z); g.add(m); return m; };
    const cyl = (r0, r1, h, color, x = 0, y = 0, z = 0, seg = 16, o) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, seg), M(color, o)); m.position.set(x, y + h / 2, z); g.add(m); return m; };
    const cone = (r, h, color, x = 0, y = 0, z = 0, seg = 16) => { const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), M(color)); m.position.set(x, y + h / 2, z); g.add(m); return m; };
    const sph = (r, color, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), M(color)); m.position.set(x, y, z); g.add(m); return m; };
    const table = (w, d, color, x = 0, z = 0) => { box(w, 0.08, d, color, x, 0.74, z); box(w - 0.1, 0.7, 0.04, color, x, 0.04, z - d / 2 + 0.02); };
    const chair = (x, z) => { box(0.45, 0.06, 0.45, DARK, x, 0.42, z); box(0.45, 0.45, 0.05, DARK, x, 0.48, z + 0.2); };
    const banner = (w, h, color, x = 0, z = 0) => { box(0.06, h, 0.06, DARK, x - w / 2, 0, z); box(0.06, h, 0.06, DARK, x + w / 2, 0, z); box(w, h * 0.45, 0.05, color, x, h * 0.5, z); };

    switch (kind) {
      case "car": {   // кроссовер на подиуме
        cyl(2.6, 2.6, 0.18, 0xdfe6f2, 0, 0, 0, 32);
        box(4.4, 0.8, 1.9, 0xb9c3d3, 0, 0.55, 0, { metalness: 0.5, roughness: 0.3 });
        box(2.6, 0.7, 1.75, 0x3a4458, -0.2, 1.35, 0, { metalness: 0.3, roughness: 0.2 });
        [[-1.4, 0.95], [1.4, 0.95], [-1.4, -0.95], [1.4, -0.95]].forEach(([x, z]) => {
          const w = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.28, 16), M(0x111318)); w.rotation.x = Math.PI / 2; w.position.set(x, 0.56, z); g.add(w);
        });
        break;
      }
      case "trophy": {
        cyl(0.7, 0.8, 1.0, WHITE); cyl(0.12, 0.2, 0.5, GOLD, 0, 1.0, 0, 16, { metalness: 0.8, roughness: 0.25 });
        cyl(0.45, 0.15, 0.6, GOLD, 0, 1.5, 0, 20, { metalness: 0.8, roughness: 0.25 });
        [-1.6, 1.6].forEach(x => { cyl(0.5, 0.55, 0.8, WHITE, x); cyl(0.25, 0.08, 0.4, GOLD, x, 0.8, 0, 16, { metalness: 0.8, roughness: 0.25 }); });
        banner(4.6, 2.6, BLUE, 0, -1.1);
        break;
      }
      case "shop": {   // киоск с навесом и стойкой с футболками
        box(3.2, 1.0, 1.2, BLUE, 0, 0, 0);
        box(3.4, 0.08, 1.4, WHITE, 0, 1.0, 0);
        [-1.5, 1.5].forEach(x => box(0.08, 1.4, 0.08, DARK, x, 1.08, -0.5));
        const roof = box(3.6, 0.12, 1.8, SKY, 0, 2.5, 0.15); roof.rotation.x = -0.2;
        [-1, 0, 1].forEach(x => box(0.5, 0.6, 0.04, [BLUE, WHITE, GOLD][x + 1], x * 0.6, 1.3, -0.55));
        break;
      }
      case "giveaway": {
        table(2.4, 0.9, BLUE);
        for (let i = 0; i < 6; i++) box(0.3, 0.25, 0.3, i % 2 ? GOLD : WHITE, -0.9 + i * 0.36, 0.82, 0);
        banner(2.4, 2.4, SKY, 0, -0.9);
        break;
      }
      case "drinks": {   // холодильники и барная стойка
        [-0.9, 0, 0.9].forEach(x => { box(0.8, 2.0, 0.7, WHITE, x, 0, -0.6); box(0.7, 1.6, 0.04, 0x9fd8f0, x, 0.25, -0.24, { transparent: true, opacity: 0.8 }); });
        box(2.8, 1.05, 0.7, BLUE, 0, 0, 0.6);
        for (let i = 0; i < 6; i++) cyl(0.05, 0.05, 0.3, 0x3fb7e8, -1 + i * 0.4, 1.05, 0.6, 8);
        break;
      }
      case "photo": {   // фоторамка / фотобудка
        box(0.25, 2.6, 0.25, GOLD, -1.3); box(0.25, 2.6, 0.25, GOLD, 1.3); box(2.85, 0.25, 0.25, GOLD, 0, 2.6);
        box(0.25, 0.25, 0.25, GOLD, 0, 0); box(2.85, 0.1, 0.25, GOLD, 0, 0);
        box(3.4, 2.8, 0.1, BLUE, 0, 0, -1.4);
        cyl(0.05, 0.05, 1.4, DARK, 0, 0, 1.4, 8); box(0.3, 0.22, 0.2, DARK, 0, 1.4, 1.4);
        break;
      }
      case "music": {   // сцена с колонками
        box(4.0, 0.5, 2.6, DARK);
        [-1.6, 1.6].forEach(x => box(0.6, 1.5, 0.6, 0x111318, x, 0.5, -0.8));
        box(1.4, 0.9, 0.6, 0x2a2f3c, 0, 0.5, -0.6);
        [-1.5, 1.5].forEach(x => box(0.1, 3.2, 0.1, 0x8e949f, x, 0, -1.2));
        box(3.2, 0.12, 0.12, 0x8e949f, 0, 3.2, -1.2);
        [-0.9, 0, 0.9].forEach((x, i) => sph(0.14, [SKY, GOLD, RED][i], x, 3.05, -1.2));
        break;
      }
      case "orchestra": {   // полукруг стульев с пюпитрами
        for (let i = 0; i < 7; i++) {
          const a = -1.2 + i * 0.4, x = Math.sin(a) * 2.2, z = -Math.cos(a) * 2.2 + 1.6;
          chair(x, z); cyl(0.02, 0.02, 1.1, DARK, x * 0.8, 0, z * 0.8 + 0.25, 6); box(0.4, 0.3, 0.03, WHITE, x * 0.8, 1.05, z * 0.8 + 0.25);
        }
        cyl(1.0, 1.0, 0.25, DARK, 0, 0, 0.9, 24);
        break;
      }
      case "tree": {   // ёлка с подарками
        cyl(0.18, 0.22, 0.6, 0x6b4a2b);
        cone(1.5, 1.8, GREEN, 0, 0.5); cone(1.15, 1.5, GREEN, 0, 1.6); cone(0.75, 1.2, GREEN, 0, 2.6);
        sph(0.18, GOLD, 0, 3.85, 0);
        [[0.9, 0.6, RED], [-1, 0.8, SKY], [0.4, -1.1, GOLD]].forEach(([x, z, c]) => box(0.45, 0.4, 0.45, c, x, 0, z));
        [[0.7, 1.2, 0.6], [-0.6, 1.9, 0.5], [0.4, 2.7, -0.3], [-0.9, 1.1, -0.5]].forEach(([x, y, z], i) => sph(0.1, [RED, GOLD, SKY, WHITE][i], x, y, z));
        table(1.8, 0.7, WHITE, 2.4, 0);
        break;
      }
      case "jump": {   // батут и планка «прыжок»
        cyl(1.4, 1.4, 0.5, DARK, 0, 0, 0, 24); cyl(1.3, 1.3, 0.04, SKY, 0, 0.5, 0, 24);
        [-1.9, 1.9].forEach(x => box(0.12, 3.2, 0.12, WHITE, x));
        box(3.9, 0.1, 0.1, GOLD, 0, 2.8);
        break;
      }
      case "kicker": {   // настольный футбол
        [-0.9, 0.9].forEach(x => {
          box(1.4, 0.25, 0.8, 0x6b4a2b, x, 0.65); box(1.3, 0.02, 0.7, GREEN, x, 0.9);
          [0, 1, 2, 3].forEach(k => box(0.03, 0.03, 1.2, 0xc0c4cc, x - 0.5 + k * 0.33, 0.92));
          box(1.2, 0.65, 0.7, DARK, x, 0);
        });
        break;
      }
      case "games": {   // игровая зона с экранами и диваном
        [-1.3, 0, 1.3].forEach(x => { box(1.1, 0.7, 0.08, 0x0b0f1a, x, 1.0, -1.0); box(1.0, 0.6, 0.02, 0x2a6fe0, x, 1.05, -0.95); });
        box(4.0, 1.0, 0.1, RED, 0, 0, -1.2);
        box(3.0, 0.45, 0.9, 0x2a2f3c, 0, 0, 0.6); box(3.0, 0.6, 0.25, 0x2a2f3c, 0, 0.45, 1.0);
        break;
      }
      case "cornhole": {   // две наклонные доски с отверстием
        [-1.5, 1.5].forEach(z => {
          const b = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.05, 1.2), M(BLUE)); b.rotation.x = z > 0 ? 0.3 : -0.3; b.position.set(0, 0.25, z); g.add(b);
          const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.06, 16), M(0x0b0f1a)); hole.rotation.x = b.rotation.x; hole.position.set(0, 0.38, z + (z > 0 ? 0.3 : -0.3)); g.add(hole);
        });
        [[0.3, 0.4], [-0.2, -0.3], [0.1, 0.8]].forEach(([x, z]) => box(0.15, 0.05, 0.15, RED, x, 0, z));
        break;
      }
      case "board": {   // доска / плакаты
        banner(3.2, 2.6, WHITE, 0, 0);
        [-1, 0, 1].forEach(x => box(0.7, 0.5, 0.02, [SKY, GOLD, RED][x + 1], x * 0.9, 1.6, 0.04));
        table(1.6, 0.7, BLUE, 0, 1.2);
        break;
      }
      case "military": {   // палатка
        const tent = new THREE.Mesh(new THREE.ConeGeometry(2.0, 2.2, 4), M(0x55663a)); tent.rotation.y = Math.PI / 4; tent.position.y = 1.1; g.add(tent);
        table(1.8, 0.7, 0x3c4a2a, 0, 2.0);
        break;
      }
      case "pitch": {   // мини-поле с воротами
        box(7.0, 0.08, 4.4, GREEN);
        box(6.6, 0.01, 0.06, WHITE, 0, 0.08); box(0.06, 0.01, 4.0, WHITE, 0, 0.08);
        [-3.3, 3.3].forEach(x => { box(0.06, 1.0, 1.6, WHITE, x); });
        box(7.2, 0.6, 0.05, BLUE, 0, 0, -2.2); box(7.2, 0.6, 0.05, BLUE, 0, 0, 2.2);
        break;
      }
      case "food": {   // фудкорт: киоски и столики с зонтами
        [-2, 2].forEach((x, i) => { box(2.4, 1.1, 1.0, i ? 0xe68a2e : RED, x, 0, -1.4); const r = box(2.6, 0.12, 1.4, WHITE, x, 2.4, -1.2); r.rotation.x = -0.15; [-1.1, 1.1].forEach(dx => box(0.07, 1.3, 0.07, DARK, x + dx, 1.1, -1.8)); });
        [[-2, 1.2], [0, 1.6], [2, 1.2]].forEach(([x, z]) => {
          cyl(0.45, 0.45, 0.05, WHITE, x, 0.72, z, 16); cyl(0.05, 0.05, 0.72, DARK, x, 0, z, 8);
          cyl(0.03, 0.03, 1.8, DARK, x, 0.72, z, 6); cone(0.9, 0.4, [SKY, GOLD, SKY][Math.abs(x) / 2], x, 2.3, z, 8);
        });
        break;
      }
      default: {   // стол с баннером: аквагрим, нанесение на форму и т. п.
        table(2.0, 0.8, BLUE); chair(-0.5, 0.7); chair(0.5, 0.7);
        banner(2.2, 2.4, SKY, 0, -0.8);
      }
    }
    return g;
  }

  window.ArenaModels = { build };
})();
