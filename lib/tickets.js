// Билеты: код из 16 символов (12 случайных + 4 контрольных), выдаётся по одному на каждое место и каждого гостя ложи.
const crypto = require("crypto");

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // без 0, O, 1, I: их легко перепутать при ручном вводе
const BODY = 12;
const CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/;

const pick = buf => Array.from(buf, b => ALPHABET[b % ALPHABET.length]).join("");
const checkPart = (body, secret) => pick(crypto.createHmac("sha256", secret).update("ticket:" + body).digest().subarray(0, 4));

function makeCode(secret) {
  const body = pick(crypto.randomBytes(BODY));
  return body + checkPart(body, secret);
}

// Принимает код в любом регистре, с пробелами и дефисами. Возвращает канонический код или null.
function verify(input, secret) {
  if (typeof input !== "string" || !secret) return null;
  const code = input.trim().toUpperCase().replace(/[\s-]/g, "");
  if (!CODE_RE.test(code)) return null;
  return checkPart(code.slice(0, BODY), secret) === code.slice(BODY) ? code : null;
}

const pretty = code => (code || "").replace(/(.{4})(?=.)/g, "$1-");

// Один билет на каждое место обычного сектора и на каждого гостя VIP-ложи.
// place — место в разобранном виде для дизайна билета: { kind: "seat", sector, row, seat, price } или { kind: "vip", box, seat | guest, of, price }.
function issueTickets(order, secret) {
  const out = [];
  const add = (label, place) => out.push({ code: makeCode(secret), orderId: order.id, matchId: order.matchId, label, place, usedAt: null, usedBy: null });
  for (const s of order.seats) add(`Сектор ${s.sector} · ряд ${s.row} · место ${s.seat}`, { kind: "seat", sector: s.sector, row: s.row, seat: s.seat, price: s.price });
  for (const v of order.vip || []) {
    if (v.whole) v.seats.forEach((n, k) => add(`${v.box} · ложа целиком · гость ${k + 1} из ${v.seats.length}`, { kind: "vip", box: v.box, guest: k + 1, of: v.seats.length, price: null }));
    else v.seats.forEach(n => add(`${v.box} · место ${n}`, { kind: "vip", box: v.box, seat: n, price: Math.round(v.price / v.seats.length) }));
  }
  return out;
}

// Место билета: из поля place, а у старых билетов — из подписи.
function placeOf(tk) {
  if (tk.place) return tk.place;
  let m = /^Сектор (\S+) · ряд (\d+) · место (\d+)$/.exec(tk.label || "");
  if (m) return { kind: "seat", sector: m[1], row: +m[2], seat: +m[3], price: null };
  m = /^(VIP \d) · (?:место (\d+)|ложа целиком · гость (\d+) из (\d+))$/.exec(tk.label || "");
  if (m) return m[2] ? { kind: "vip", box: m[1], seat: +m[2], price: null } : { kind: "vip", box: m[1], guest: +m[3], of: +m[4], price: null };
  return { kind: "other", price: null };
}

module.exports = { verify, issueTickets, placeOf, pretty };
