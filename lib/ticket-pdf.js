// PDF-билеты FC Semey: страница A4 на каждый билет. Сверху — билет с отрывным корешком (QR с логотипом),
// посередине — маршрут и мини-схема арены с подсвеченным сектором, внизу — правила на трёх языках и контакты.
const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const { qrText, qrMatrix } = require("./qr-art");

const FONTS = path.join(__dirname, "..", "assets", "fonts");
const LOGO = path.join(__dirname, "..", "public", "logo.png");
const HALL = (() => {
  const src = fs.readFileSync(path.join(__dirname, "..", "public", "hall-map.js"), "utf8");
  return JSON.parse(src.slice(src.indexOf("=") + 1).trim().replace(/;$/, ""));
})();

const C = { navy: "#0b1638", deep: "#071027", ink: "#16203d", sky: "#87cee6", gold: "#f0c179", goldDark: "#b9894a", grey: "#5d6782", line: "#d9e1ee", paper: "#f4f7fc", red: "#d8403f" };
const W = 595.28, M = 28;

const fmtDate = iso => {
  const d = new Date(iso), tz = "Asia/Almaty";
  const date = d.toLocaleDateString("ru-RU", { timeZone: tz, day: "numeric", month: "long", year: "numeric" }).replace(/\s*г\.$/, "");
  const wd = d.toLocaleDateString("ru-RU", { timeZone: tz, weekday: "long" });
  const time = d.toLocaleTimeString("ru-RU", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
  return { date, wd, time };
};
const money = n => (Number.isFinite(n) ? n.toLocaleString("ru-RU").replace(/\u00a0/g, " ") + " ₸" : "");
const pretty = code => code.replace(/(.{4})(?=.)/g, "$1-");

const RULES = {
  kk: ["Билет бір адамның бір рет кіруіне жарамды.", "QR-кодты әлеуметтік желілерде жарияламаңыз: алғаш көрсеткен адам кіреді.", "Билетті басып шығару міндетті емес, телефон экраны жеткілікті.", "Ұйымдастырушы жеке куәлікті тексеруге құқылы.", "Арена ережелерін сақтаңыз және басқа көрермендерді құрметтеңіз."],
  ru: ["Билет действует на один вход одного человека.", "Не публикуйте QR-код в соцсетях: проходит тот, кто покажет его первым.", "Распечатывать билет не обязательно, хватит экрана телефона.", "Организатор вправе проверить документ, удостоверяющий личность."],
  en: ["Valid for one entry of one person.", "Do not post the QR code online: the first person to show it gets in.", "No need to print: a phone screen is enough.", "The organizer may ask for an ID.", "Follow the arena rules and respect other spectators."],
};

// ---------- рисование ----------
function qrDraw(doc, text, x, y, size) {
  const m = qrMatrix(text), u = size / m.n;
  doc.save().fillColor(C.navy);
  for (const [r, c] of m.dots) doc.roundedRect(x + c * u + u * 0.06, y + r * u + u * 0.06, u * 0.88, u * 0.88, u * 0.3).fill();
  for (const [r, c] of m.finders) {
    const fx = x + c * u, fy = y + r * u;
    doc.roundedRect(fx, fy, 7 * u, 7 * u, 2.2 * u).fill(C.navy);
    doc.roundedRect(fx + u, fy + u, 5 * u, 5 * u, 1.5 * u).fill("#ffffff");
    doc.roundedRect(fx + 2 * u, fy + 2 * u, 3 * u, 3 * u, 1 * u).fill(C.navy);
  }
  const hs = m.hole.size * u, hx = x + m.hole.at * u, hy = y + m.hole.at * u;
  doc.roundedRect(hx + u * 0.4, hy + u * 0.4, hs - u * 0.8, hs - u * 0.8, hs * 0.22).fill("#ffffff");
  const ls = hs - u * 1.6;
  doc.image(LOGO, hx + (hs - ls) / 2, hy + (hs - ls) / 2, { width: ls, height: ls });
  doc.restore();
}

function courtPattern(doc, x, y, w, h) {
  doc.save().lineWidth(1).strokeColor(C.sky).strokeOpacity(0.09);
  doc.rect(x, y, w, h).stroke();
  doc.moveTo(x + w / 2, y).lineTo(x + w / 2, y + h).stroke();
  doc.circle(x + w / 2, y + h / 2, h * 0.17).stroke();
  for (const s of [-1, 1]) {
    const gx = s < 0 ? x : x + w, r = h * 0.3;
    doc.path(`M ${gx} ${y + h / 2 - r} A ${r} ${r} 0 0 ${s < 0 ? 1 : 0} ${gx} ${y + h / 2 + r}`).stroke();
  }
  doc.restore();
}

function tile(doc, x, y, w, h, label, value) {
  doc.save();
  doc.roundedRect(x, y, w, h, 10).fillOpacity(0.07).fill("#ffffff");
  doc.roundedRect(x, y, w, h, 10).lineWidth(0.8).strokeOpacity(0.35).stroke(C.sky);
  doc.restore();
  doc.font("B").fontSize(6.6).fillColor(C.sky, 1).text(label, x + 10, y + 9, { width: w - 20, characterSpacing: 0.7, lineBreak: false });
  let size = 27;
  doc.font("H").fontSize(size);
  while (size > 14 && doc.widthOfString(value) > w - 20) doc.fontSize(--size);
  doc.fillColor(C.gold).text(value, x + 10, y + h - size - 8, { width: w - 20, lineBreak: false });
}

function hallMap(doc, x, y, w, h, place, entrances) {
  const scale = Math.min(w / 86, h / 72), cx = x + w / 2, cy = y + h / 2 + 2;
  const P = ([px, pz]) => [cx + px * scale, cy + pz * scale];
  doc.save();
  doc.roundedRect(x, y, w, h, 12).fill(C.paper);
  // площадка
  const [cw, cd] = HALL.court;
  doc.rect(cx - (cw / 2) * scale, cy - (cd / 2) * scale, cw * scale, cd * scale).fill("#e6d2ab");
  doc.lineWidth(0.6).strokeColor("#ffffff").rect(cx - (cw / 2 - 1.5) * scale, cy - (cd / 2 - 1.5) * scale, (cw - 3) * scale, (cd - 3) * scale).stroke();
  doc.moveTo(cx, cy - (cd / 2 - 1.5) * scale).lineTo(cx, cy + (cd / 2 - 1.5) * scale).stroke();
  doc.circle(cx, cy, 2.6 * scale).stroke();
  const mine = place.kind === "seat" ? place.sector : null, mineVip = place.kind === "vip" ? place.box : null;
  for (const [name, poly] of Object.entries(HALL.sectors)) {
    const pts = poly.map(P);
    doc.polygon(...pts).fill(name === mine ? C.gold : "#c5d2e8");
    if (name === mine) doc.polygon(...pts).lineWidth(1).stroke(C.goldDark);
  }
  for (const [name, [x0, z0, x1, z1]] of Object.entries(HALL.vip)) {
    const [ax, az] = P([x0, z0]), [bx, bz] = P([x1, z1]);
    doc.rect(ax, az, bx - ax, bz - az).fill(name === mineVip ? C.gold : "#9fb2d3");
  }
  // подпись своего сектора или ложи
  const label = mine || mineVip;
  if (label) {
    const pts = mine ? HALL.sectors[mine] : (() => { const [x0, z0, x1, z1] = HALL.vip[mineVip]; return [[x0, z0], [x1, z1]]; })();
    const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, mz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const [lx, ly] = P([mx, mz]);
    doc.font("H").fontSize(8.5);
    const tw = doc.widthOfString(label) + 10, ty = mz > 0 ? ly + 7 : ly - 21;
    doc.roundedRect(lx - tw / 2, ty, tw, 14, 7).fill(C.navy);
    doc.fillColor("#ffffff").text(label, lx - tw / 2, ty + 2.2, { width: tw, align: "center", lineBreak: false });
  }
  // входы: 0° — торец A (справа), 90° — сторона B (снизу)
  for (const e of entrances) {
    const a = (e.angle * Math.PI) / 180, ex = cx + Math.cos(a) * 41.5 * scale, ey = cy + Math.sin(a) * 33.5 * scale;
    const dx = -Math.cos(a), dy = -Math.sin(a), s = 5;
    doc.polygon([ex + dx * s, ey + dy * s], [ex - dy * s * 0.8, ey + dx * s * 0.8], [ex + dy * s * 0.8, ey - dx * s * 0.8]).fill(C.navy);
  }
  doc.restore();
}

// значки запретов: перечёркнутый круг и простой рисунок
const ICONS = {
  alcohol: (doc, x, y) => { doc.roundedRect(x - 4, y - 2, 8, 11, 2).fill(C.ink); doc.rect(x - 1.6, y - 9, 3.2, 8).fill(C.ink); },
  glass: (doc, x, y) => { doc.polygon([x - 5.5, y - 8], [x + 5.5, y - 8], [x + 3.5, y + 1], [x - 3.5, y + 1]).fill(C.ink); doc.rect(x - 0.8, y + 1, 1.6, 6).fill(C.ink); doc.rect(x - 4, y + 7, 8, 1.6).fill(C.ink); },
  fire: (doc, x, y) => { doc.path(`M ${x} ${y - 9} C ${x + 8} ${y - 2} ${x + 6} ${y + 8} ${x} ${y + 8} C ${x - 6} ${y + 8} ${x - 7} ${y + 1} ${x - 2.5} ${y - 4} C ${x - 1.5} ${y - 1} ${x + 1} ${y - 2} ${x} ${y - 9} Z`).fill(C.ink); },
  smoke: (doc, x, y) => { doc.rect(x - 9, y - 1, 13, 4).fill(C.ink); doc.rect(x + 4.5, y - 1, 4, 4).fill(C.goldDark); doc.lineWidth(1.2).strokeColor(C.ink).path(`M ${x - 7} ${y - 3} C ${x - 9} ${y - 6} ${x - 4} ${y - 7} ${x - 6} ${y - 10}`).stroke(); },
  bag: (doc, x, y) => { doc.roundedRect(x - 7, y - 3, 14, 11, 2).fill(C.ink); doc.lineWidth(1.6).strokeColor(C.ink).path(`M ${x - 3.5} ${y - 3} C ${x - 3.5} ${y - 9} ${x + 3.5} ${y - 9} ${x + 3.5} ${y - 3}`).stroke(); },
  pets: (doc, x, y) => { doc.ellipse(x, y + 3.5, 5, 4).fill(C.ink); for (const [dx, dy] of [[-5.5, -2], [-2, -6], [2, -6], [5.5, -2]]) doc.circle(x + dx, y + dy, 1.9).fill(C.ink); },
};
function banIcon(doc, kind, x, y, caption) {
  const r = 15;
  doc.save();
  doc.circle(x, y, r).fill("#ffffff");
  ICONS[kind](doc, x, y);
  doc.lineWidth(2.4).strokeColor(C.red).circle(x, y, r).stroke();
  doc.moveTo(x - r * 0.7, y - r * 0.7).lineTo(x + r * 0.7, y + r * 0.7).stroke();
  doc.restore();
  doc.font("R").fontSize(6.8).fillColor(C.grey).text(caption, x - 34, y + r + 5, { width: 68, align: "center" });
}

function ticketPage(doc, t, ctx) {
  const { match, visit, base, order, routeFor, entrancesFor, tierOf } = ctx;
  const p = t.place, when = fmtDate(match.startsAt);
  const cardX = M, cardY = M, cardW = W - 2 * M, cardH = 330, stubW = 170, cut = cardX + cardW - stubW;

  // ---------- билет ----------
  doc.save();
  doc.roundedRect(cardX, cardY, cardW, cardH, 18).clip();
  const grad = doc.linearGradient(cardX, cardY, cut, cardY + cardH);
  grad.stop(0, "#12245a").stop(0.55, C.navy).stop(1, C.deep);
  doc.rect(cardX, cardY, cardW, cardH).fill(grad);
  courtPattern(doc, cardX + 150, cardY + 30, 330, 190);
  const gold = doc.linearGradient(cardX, 0, cut, 0);
  gold.stop(0, C.gold).stop(1, "#f7dca8");
  doc.rect(cardX, cardY, cut - cardX, 4).fill(gold);
  doc.rect(cut, cardY, stubW, cardH).fill("#ffffff");
  doc.rect(cut, cardY, stubW, 4).fill(C.sky);
  doc.restore();
  // вырезы и линия отрыва
  doc.circle(cut, cardY, 10).fill("#ffffff");
  doc.circle(cut, cardY + cardH, 10).fill("#ffffff");
  doc.save().lineWidth(1).dash(2.5, { space: 4 }).strokeColor("#9aa8c4").moveTo(cut, cardY + 16).lineTo(cut, cardY + cardH - 16).stroke().undash().restore();

  // шапка
  const px = cardX + 24;
  doc.image(LOGO, px, cardY + 22, { width: 42, height: 42 });
  doc.font("H").fontSize(17).fillColor("#ffffff").text("FC SEMEY", px + 52, cardY + 24, { characterSpacing: 1.6, lineBreak: false });
  doc.font("B").fontSize(6.8).fillColor(C.sky).text("ЭЛЕКТРОНДЫ БИЛЕТ · ЭЛЕКТРОННЫЙ БИЛЕТ", px + 52, cardY + 47, { characterSpacing: 1, lineBreak: false });
  const tierText = p.kind === "vip" ? "VIP-ЛОЖА" : tierOf(p.sector) === "lower" ? "НИЖНИЙ ЯРУС" : "ВЕРХНИЙ ЯРУС";
  doc.font("B").fontSize(7.5);
  const pillW = doc.widthOfString(tierText) + 18, pillX = cut - 22 - pillW;
  doc.roundedRect(pillX, cardY + 30, pillW, 18, 9).lineWidth(1).stroke(C.gold);
  doc.fillColor(C.gold).text(tierText, pillX, cardY + 35, { width: pillW, align: "center", characterSpacing: 0.6, lineBreak: false });

  // матч, дата, место проведения
  const textW = cut - px - 24;
  let size = 29;
  doc.font("H").fontSize(size);
  while (size > 18 && doc.heightOfString(match.title, { width: textW }) > size * 2.3) doc.fontSize(--size);
  doc.fillColor("#ffffff").text(match.title, px, cardY + 80, { width: textW, lineGap: -3 });
  let ty = doc.y + 8;
  doc.font("B").fontSize(12.5).fillColor(C.gold).text(`${when.date}, ${when.wd} · ${when.time}`, px, ty, { width: textW });
  ty = doc.y + 3;
  if (visit.doorsOpen) doc.font("R").fontSize(8.5).fillColor("#ffffff", 0.72).text(`Есіктер ашылады · Вход открывается ${visit.doorsOpen}`, px, ty, { width: textW });
  ty = doc.y + 7;
  doc.font("B").fontSize(10).fillColor("#ffffff", 1).text(visit.venueName || match.venue || "", px, ty, { width: textW });
  if (visit.address) doc.font("R").fontSize(8.5).fillColor("#ffffff", 0.72).text(visit.address, px, doc.y + 1, { width: textW });
  doc.fillOpacity(1);

  // место крупно
  const tilesY = cardY + cardH - 24 - 18 - 62, gap = 8, tw = (textW - 2 * gap) / 3;
  const tiles = p.kind === "seat"
    ? [["СЕКТОР", p.sector], ["ҚАТАР · РЯД", String(p.row)], ["ОРЫН · МЕСТО", String(p.seat)]]
    : p.kind === "vip"
      ? [["ЛОЖА", p.box], p.seat ? ["ОРЫН · МЕСТО", String(p.seat)] : ["ҚОНАҚ · ГОСТЬ", `${p.guest} / ${p.of}`], ["ТҮРІ · ТИП", p.seat ? "Место" : "Вся ложа"]]
      : [["БИЛЕТ", t.label || ""], ["", ""], ["", ""]];
  tiles.forEach(([l, v], k) => tile(doc, px + k * (tw + gap), tilesY, tw, 62, l, v));
  doc.font("R").fontSize(8.5).fillColor("#ffffff", 0.8).text(`Келуші · Посетитель: `, px, tilesY + 62 + 10, { continued: true, lineBreak: false })
    .font("B").fillColor("#ffffff", 1).text(order.name || "", { lineBreak: false });
  const price = p.price ? money(p.price) : "";
  if (price) {
    doc.font("B").fontSize(8.5);
    doc.fillColor(C.gold).text(`Бағасы · Цена: ${price}`, px, tilesY + 62 + 10, { width: textW, align: "right", lineBreak: false });
  }

  // корешок: вход, QR, код
  const sx = cut + 16, sw = stubW - 32;
  const sector = p.kind === "seat" ? p.sector : (ctx.vipSector[p.box] || "*");
  const ent = entrancesFor(visit, sector).map(e => e.name);
  doc.font("B").fontSize(6.6).fillColor(C.grey).text("КІРУ · ВХОД", sx, cardY + 22, { width: sw, align: "center", characterSpacing: 0.8 });
  doc.font("H").fontSize(11).fillColor(C.navy).text(ent.join(" / ") || "Главный вход", sx, cardY + 33, { width: sw, align: "center" });
  const qrSize = 132, qx = cut + (stubW - qrSize) / 2, qy = cardY + 84;
  qrDraw(doc, qrText(base, t.code), qx, qy, qrSize);
  doc.font("B").fontSize(9).fillColor(C.navy).text(pretty(t.code), sx - 6, qy + qrSize + 10, { width: sw + 12, align: "center", characterSpacing: 0.4 });
  doc.font("R").fontSize(7).fillColor(C.grey).text("Кіреберісте QR-кодты көрсетіңіз\nПокажите QR-код на входе", sx, qy + qrSize + 26, { width: sw, align: "center", lineGap: 1 });
  doc.font("R").fontSize(6.8).fillColor(C.grey).text(`Тапсырыс · Заказ ${order.id}`, sx, cardY + cardH - 24, { width: sw, align: "center" });

  // ---------- как пройти и схема ----------
  const midY = cardY + cardH + 26;
  doc.font("H").fontSize(15).fillColor(C.navy).text("Как пройти к месту", M, midY);
  doc.font("R").fontSize(8).fillColor(C.grey).text("Орынға қалай жетуге болады", M, doc.y + 1);
  let sy = doc.y + 10;
  const steps = routeFor(visit, t.label);
  steps.forEach((s, k) => {
    doc.circle(M + 9, sy + 7, 9).fill(C.sky);
    doc.font("H").fontSize(9).fillColor(C.navy).text(String(k + 1), M, sy + 2.2, { width: 18, align: "center" });
    doc.font("R").fontSize(9.3).fillColor(C.ink).text(s, M + 26, sy, { width: 268, lineGap: 1 });
    sy = doc.y + 8;
  });
  const mapX = M + 314, mapW = W - M - mapX, mapH = 178;
  hallMap(doc, mapX, midY, mapW, mapH, p, visit.entrances || []);
  doc.font("R").fontSize(7.2).fillColor(C.grey).text("Сіздің орныңыз сары түспен белгіленген · Ваш сектор выделен золотым, стрелки — входы", mapX, midY + mapH + 5, { width: mapW, align: "center" });

  // ---------- правила, значки, контакты ----------
  const ruleY = 612;
  doc.moveTo(M, ruleY - 10).lineTo(W - M, ruleY - 10).lineWidth(0.6).stroke(C.line);
  const colW = (W - 2 * M - 24) / 3;
  // правила арены из админки дописываются к русской колонке, пока помещаются над значками
  const ICONS_MAX_Y = 767, ruleBottom = ICONS_MAX_Y - 15 - 12;
  const cols = [["Ережелер", RULES.kk], ["Правила", [...RULES.ru, ...(visit.rules || [])]], ["Rules", RULES.en]];
  let colsBottom = ruleY;
  cols.forEach(([h, list], k) => {
    const x = M + k * (colW + 12);
    doc.font("B").fontSize(8.5).fillColor(C.navy).text(h, x, ruleY, { width: colW });
    let yy = doc.y + 3;
    for (const r of list) {
      doc.font("R").fontSize(6.8);
      if (yy + doc.heightOfString(r, { width: colW - 7, lineGap: 0.5 }) > ruleBottom) break;
      doc.circle(x + 2, yy + 3.6, 1.3).fill(C.sky);
      doc.fillColor(C.ink).text(r, x + 7, yy, { width: colW - 7, lineGap: 0.5 });
      yy = doc.y + 2.5;
    }
    colsBottom = Math.max(colsBottom, yy);
  });
  const icons = [["alcohol", "Алкоголь"], ["glass", "Стекло"], ["fire", "Пиротехника"], ["smoke", "Курение"], ["bag", "Большие сумки"], ["pets", "Животные"]];
  const iy = Math.min(ICONS_MAX_Y, Math.max(748, colsBottom + 24)), step = (W - 2 * M) / icons.length;
  icons.forEach(([k, cap], i) => banIcon(doc, k, M + step * (i + 0.5), iy, cap));

  doc.rect(M, 800, W - 2 * M, 1.2).fill(C.gold);
  const contacts = [visit.supportPhone, visit.supportEmail, visit.site].filter(Boolean).join(" · ");
  doc.font("B").fontSize(7.5).fillColor(C.navy).text(`Қолдау · Поддержка: ${contacts}`, M, 807, { width: 340, lineBreak: false });
  doc.font("R").fontSize(7.5).fillColor(C.grey).text(`Билет коды · Код билета: ${pretty(t.code)}`, M, 807, { width: W - 2 * M, align: "right", lineBreak: false });
}

// tickets: [{ code, label, place }]; ctx: { match, visit, base, order: { id, name }, routeFor, entrancesFor, tierOf, vipSector }
function renderTickets(tickets, ctx) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0, autoFirstPage: false, info: { Title: `Билеты ${ctx.order.id} — ${ctx.match.title}`, Author: "FC Semey", Creator: "FC Semey Tickets" } });
    doc.registerFont("R", path.join(FONTS, "NotoSans-Regular.ttf"));
    doc.registerFont("B", path.join(FONTS, "NotoSans-Bold.ttf"));
    doc.registerFont("H", path.join(FONTS, "NotoSans-CondensedExtraBold.ttf"));
    const chunks = [];
    doc.on("data", c => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      for (const t of tickets) { doc.addPage(); ticketPage(doc, t, ctx); }
      doc.end();
    } catch (err) { reject(err); }
  });
}

module.exports = { renderTickets, HALL };
