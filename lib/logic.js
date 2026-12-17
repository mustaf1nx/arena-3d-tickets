const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const ACT = require("./activities");

// ---------- места ----------
// public/seats-data.js: window.SEATS = [[сектор, ряд, место, x, y, флаг_повтора], ...]; индекс в массиве — id места
function loadSeats() {
  const src = fs.readFileSync(path.join(__dirname, "..", "public", "seats-data.js"), "utf8");
  const json = src.replace(/^\s*window\.SEATS\s*=\s*/, "").replace(/;\s*$/, "");
  return JSON.parse(json).map(([sector, row, seat, , , flag], i) => ({ i, sector, row, seat, flag: !!flag }));
}

const SEATS = loadSeats();
const SECTORS = {};
for (const s of SEATS) {
  const e = (SECTORS[s.sector] ||= { name: s.sector, seats: 0, sellable: 0, rowMin: 99, rowMax: 0 });
  e.seats++;
  if (!s.flag) e.sellable++;
  e.rowMin = Math.min(e.rowMin, s.row);
  e.rowMax = Math.max(e.rowMax, s.row);
}
for (const e of Object.values(SECTORS)) e.tier = e.rowMax <= 6 ? "lower" : "upper";
const SECTOR_NAMES = Object.keys(SECTORS).sort((a, b) => a[0].localeCompare(b[0]) || (+a.slice(1)) - (+b.slice(1)));

// ---------- цены ----------
function tierPrice(tiers, row) {
  for (const t of tiers) if (row <= t.maxRow) return t.price;
  return tiers[tiers.length - 1].price;
}
function seatPrice(match, seat) {
  const o = match.sectorPrices && match.sectorPrices[seat.sector];
  return Number.isInteger(o) ? o : tierPrice(match.tiers, seat.row);
}

// ---------- демо-заполнение (те же псевдослучайные «проданные» места, что рисует сайт) ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const demoCache = new Map();
function demoSoldSet(match) {
  const share = Number(match.demoFill) || 0;
  if (share <= 0) return new Set();
  const key = `${match.demoSeed}|${share}`;
  let set = demoCache.get(key);
  if (!set) {
    const rnd = mulberry32(match.demoSeed | 0);
    set = new Set();
    for (const s of SEATS) { if (!s.flag && rnd() < share) set.add(s.i); }
    demoCache.set(key, set);
    if (demoCache.size > 50) demoCache.delete(demoCache.keys().next().value);
  }
  return set;
}

// ---------- проверка входных данных матча ----------
const STATUSES = ["draft", "on_sale", "closed"];
const isStr = (v, min, max) => typeof v === "string" && v.trim().length >= min && v.trim().length <= max;

const MEDIA_ID = /^[a-f0-9]{16}\.(png|jpg|webp)$/;

function cleanMatch(input, base, ctx = {}) {
  const errors = [];
  const out = { ...base };
  const mediaHas = ctx.mediaHas || (() => true);
  for (const key of ["awayLogo", "cubeImage"]) {
    if (input[key] === undefined) continue;
    if (input[key] === null || input[key] === "") out[key] = null;
    else if (typeof input[key] === "string" && MEDIA_ID.test(input[key]) && mediaHas(input[key])) out[key] = input[key];
    else errors.push("Картинка не найдена: загрузите её заново");
  }
  if (input.cubeInfo !== undefined) out.cubeInfo = input.cubeInfo !== false;
  const set = (k, v) => { out[k] = v; };

  if (input.title !== undefined) { if (isStr(input.title, 1, 120)) set("title", input.title.trim()); else errors.push("Название: 1–120 символов"); }
  if (input.home !== undefined) { if (isStr(input.home, 0, 60) || input.home === "") set("home", String(input.home).trim()); else errors.push("Хозяева: до 60 символов"); }
  if (input.away !== undefined) { if (isStr(input.away, 0, 60) || input.away === "") set("away", String(input.away).trim()); else errors.push("Гости: до 60 символов"); }
  if (input.venue !== undefined) { if (isStr(input.venue, 0, 80) || input.venue === "") set("venue", String(input.venue).trim()); else errors.push("Площадка: до 80 символов"); }
  if (input.startsAt !== undefined) {
    const d = new Date(input.startsAt);
    if (typeof input.startsAt === "string" && !isNaN(d)) set("startsAt", d.toISOString()); else errors.push("Дата и время указаны неверно");
  }
  if (input.status !== undefined) { if (STATUSES.includes(input.status)) set("status", input.status); else errors.push("Статус продажи указан неверно"); }
  if (input.demoFill !== undefined) {
    const v = Number(input.demoFill);
    if (Number.isFinite(v) && v >= 0 && v <= 0.8) set("demoFill", Math.round(v * 100) / 100); else errors.push("Демо-заполнение: от 0 до 80%");
  }
  if (input.maxSeatsPerOrder !== undefined) {
    const v = Number(input.maxSeatsPerOrder);
    if (Number.isInteger(v) && v >= 1 && v <= 20) set("maxSeatsPerOrder", v); else errors.push("Максимум мест в заказе: от 1 до 20");
  }
  // очередь ожидания на старте продажи: пускаем покупателей порциями в минуту
  if (input.queue !== undefined) {
    const q = input.queue && typeof input.queue === "object" ? input.queue : null;
    const per = q ? Number(q.perMinute) : NaN;
    if (!q) errors.push("Очередь: неверные данные");
    else if (q.enabled && !(Number.isInteger(per) && per >= 1 && per <= 600)) errors.push("Очередь: пускать от 1 до 600 человек в минуту");
    else set("queue", { enabled: !!q.enabled, perMinute: Number.isInteger(per) && per >= 1 ? per : 60 });
  }
  if (input.closedSectors !== undefined) {
    if (Array.isArray(input.closedSectors) && input.closedSectors.every(n => typeof n === "string" && SECTORS[n])) set("closedSectors", [...new Set(input.closedSectors)].sort());
    else errors.push("Список закрытых секторов содержит неизвестный сектор");
  }
  if (input.tiers !== undefined) {
    const t = input.tiers;
    let ok = Array.isArray(t) && t.length >= 1 && t.length <= 6;
    const tiers = [];
    if (ok) {
      let prev = 0;
      t.forEach((x, idx) => {
        const last = idx === t.length - 1;
        const maxRow = last ? 99 : Number(x && x.maxRow);
        const price = Number(x && x.price);
        if (!x || !isStr(x.label, 1, 40) || !Number.isInteger(maxRow) || maxRow <= prev || maxRow > 99 || !Number.isInteger(price) || price < 0 || price > 10000000) ok = false;
        else { tiers.push({ label: x.label.trim(), maxRow, price }); prev = maxRow; }
      });
    }
    if (ok) set("tiers", tiers); else errors.push("Тарифы по рядам: до 6 строк, границы рядов по возрастанию, цена целая от 0 до 10 000 000");
  }
  if (input.sectorPrices !== undefined) {
    const sp = input.sectorPrices;
    const res = {};
    let ok = sp && typeof sp === "object" && !Array.isArray(sp);
    if (ok) {
      for (const [k, v] of Object.entries(sp)) {
        if (!SECTORS[k] || !Number.isInteger(v) || v < 0 || v > 10000000) { ok = false; break; }
        res[k] = v;
      }
    }
    if (ok) set("sectorPrices", res); else errors.push("Цены по секторам: целые числа от 0 до 10 000 000");
  }
  if (input.vip !== undefined) {
    const v = input.vip;
    const res = { ...(out.vip || defaultVip()) };
    let ok = v && typeof v === "object" && !Array.isArray(v);
    if (ok) {
      for (const [name, x] of Object.entries(v)) {
        if (!VIP_NAMES.includes(name) || !x || typeof x !== "object") { ok = false; break; }
        const seats = Number(x.seats), seatPrice = Number(x.seatPrice);
        const boxPrice = x.boxPrice === null || x.boxPrice === undefined || x.boxPrice === "" ? null : Number(x.boxPrice);
        if (!Number.isInteger(seats) || seats < 0 || seats > 40 || !VIP_MODES.includes(x.mode)
          || !Number.isInteger(seatPrice) || seatPrice < 0 || seatPrice > 10000000
          || (boxPrice !== null && (!Number.isInteger(boxPrice) || boxPrice < 0 || boxPrice > 100000000))) { ok = false; break; }
        res[name] = { open: x.open === true, seats, mode: x.mode, seatPrice, boxPrice };
      }
    }
    if (ok) out.vip = res; else errors.push("VIP-ложи: мест от 0 до 40, цены целые, режим «по местам», «целиком» или «оба»");
  }
  if (input.activities !== undefined) {
    const r = ACT.cleanActivities(input.activities);
    if (r.errors.length) errors.push(...r.errors.map(e => "Активности: " + e)); else out.activities = r.list;
  }
  return { errors, match: out };
}

// ---------- VIP-ложи ----------
const VIP_NAMES = ["VIP 1", "VIP 2", "VIP 3", "VIP 4"];
const VIP_MODES = ["seats", "whole", "both"];
function defaultVip() {
  const box = (open, seats, mode, seatPrice, boxPrice) => ({ open, seats, mode, seatPrice, boxPrice });
  return {
    "VIP 1": box(false, 0, "both", 30000, null),
    "VIP 2": box(true, 9, "whole", 33000, 300000),
    "VIP 3": box(true, 15, "whole", 20000, 300000),
    "VIP 4": box(true, 15, "seats", 15000, null),
  };
}
function vipWholePrice(v) { return v.boxPrice !== null && v.boxPrice !== undefined ? v.boxPrice : v.seatPrice * v.seats; }

function newId(prefix) { return prefix + crypto.randomBytes(5).toString("hex"); }

function defaultMatch(extra) {
  const start = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  start.setUTCHours(13, 0, 0, 0); // 18:00 по Алматы (UTC+5)
  return {
    id: newId("m_"),
    title: "Футзал · Название матча",
    home: "ФК Семей",
    away: "Гости",
    venue: "Арена",
    startsAt: start.toISOString(),
    status: "draft",
    awayLogo: null,
    cubeImage: null,
    cubeInfo: true,
    demoFill: 0,
    demoSeed: 42,
    maxSeatsPerOrder: 10,
    queue: { enabled: false, perMinute: 60 },
    closedSectors: [],
    tiers: [
      { label: "Ряды 1–6", maxRow: 6, price: 15000 },
      { label: "Ряды 7–12", maxRow: 12, price: 10000 },
      { label: "Ряды 13–18", maxRow: 99, price: 6000 },
    ],
    sectorPrices: {},
    vip: defaultVip(),
    activities: ACT.defaultActivities(),
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

module.exports = { SEATS, SECTORS, SECTOR_NAMES, STATUSES, VIP_NAMES, VIP_MODES, defaultVip, vipWholePrice, tierPrice, seatPrice, demoSoldSet, cleanMatch, defaultMatch, newId };
