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
function issueTickets(order, secret) {
  const out = [];
  const add = label => out.push({ code: makeCode(secret), orderId: order.id, matchId: order.matchId, label, usedAt: null, usedBy: null });
  for (const s of order.seats) add(`Сектор ${s.sector} · ряд ${s.row} · место ${s.seat}`);
  for (const v of order.vip || []) {
    if (v.whole) v.seats.forEach((n, k) => add(`${v.box} · ложа целиком · гость ${k + 1} из ${v.seats.length}`));
    else v.seats.forEach(n => add(`${v.box} · место ${n}`));
  }
  return out;
}

module.exports = { verify, issueTickets, pretty };
