// Защита от ботов и перекупщиков: одноразовая вычислительная задача перед заказом (proof-of-work),
// сессия покупателя в cookie и лимиты активных броней по сессии, телефону и почте.
const crypto = require("crypto");

const CHALLENGE_TTL_MS = 5 * 60e3;
const SESSION_MAX_AGE_S = 24 * 3600;
const challenges = new Map();   // id -> { prefix, bits, exp }

const sha = s => crypto.createHash("sha256").update(s).digest();
const hashOf = s => sha(String(s)).toString("hex");

// сколько старших нулевых бит в хеше
function leadingZeroBits(buf) {
  let n = 0;
  for (const b of buf) {
    if (b === 0) { n += 8; continue; }
    return n + Math.clz32(b) - 24;
  }
  return n;
}

function purge(now) {
  for (const [id, c] of challenges) if (c.exp < now) challenges.delete(id);
}

function newChallenge(bits = 16, now = Date.now()) {
  purge(now);
  const id = crypto.randomBytes(12).toString("hex"), prefix = crypto.randomBytes(12).toString("hex");
  const exp = now + CHALLENGE_TTL_MS;
  challenges.set(id, { prefix, bits, exp });
  return { id, prefix, bits, expiresAt: new Date(exp).toISOString() };
}

// вызов одноразовый: после проверки (даже неудачной) его нельзя использовать снова
function checkPow(id, nonce, now = Date.now()) {
  const c = challenges.get(id);
  if (!c) return false;
  challenges.delete(id);
  if (c.exp < now) return false;
  if (typeof nonce !== "string" && typeof nonce !== "number") return false;
  return leadingZeroBits(sha(c.prefix + String(nonce))) >= c.bits;
}

// cookie сессии: случайный id, в базе хранится только хеш
function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function ensureSession(req, res) {
  const cur = parseCookies(req.headers.cookie).fc_sess;
  if (cur && /^[a-f0-9]{32}$/.test(cur)) return hashOf(cur);
  const id = crypto.randomBytes(16).toString("hex");
  const secure = req.secure ? "; Secure" : "";
  res.append("Set-Cookie", `fc_sess=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_S}${secure}`);
  return hashOf(id);
}

const BUYER_SEAT_LIMIT = () => Number(process.env.BUYER_SEAT_LIMIT) || 12;
const HOLD_LIMIT = { session: 3, phone: 2, email: 2 };

const phoneKey = p => String(p || "").replace(/\D/g, "").replace(/^8(\d{10})$/, "7$1");
const emailKey = e => String(e || "").trim().toLowerCase();
// лимит мест считаем по обычным местам и по местам в ложах поштучно; ложа целиком (обычно для компании) в лимит не входит
const seatsOf = o => (o.seats || []).length + (o.vip || []).filter(v => !v.whole).reduce((a, v) => a + (v.seats || []).length, 0);

// Возвращает код ошибки или null. orders — все заказы; now — текущее время.
function buyerLimitError({ orders, matchId, sessHash, phone, email, seats, now = Date.now() }) {
  const pk = phoneKey(phone), ek = emailKey(email);
  let bySession = 0, byPhone = 0, byEmail = 0, matchSeats = 0;
  for (const o of orders) {
    const active = o.status === "pending" && o.payment && new Date(o.payment.expiresAt).getTime() > now;
    if (active && o.sessHash === sessHash) bySession++;
    if (active && phoneKey(o.phone) === pk) byPhone++;
    if (active && emailKey(o.email) === ek) byEmail++;
    if (o.matchId === matchId && (o.status === "paid" || active) && phoneKey(o.phone) === pk) matchSeats += seatsOf(o);
  }
  if (bySession >= HOLD_LIMIT.session || byPhone >= HOLD_LIMIT.phone || byEmail >= HOLD_LIMIT.email) return "too_many_holds";
  if (matchSeats + seats > BUYER_SEAT_LIMIT()) return "buyer_limit";
  return null;
}

module.exports = { newChallenge, checkPow, leadingZeroBits, ensureSession, parseCookies, buyerLimitError, phoneKey, emailKey, hashOf, HOLD_LIMIT, BUYER_SEAT_LIMIT };
