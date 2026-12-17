const express = require("express");
const crypto = require("crypto");
const path = require("path");
const store = require("./lib/store");
const L = require("./lib/logic");
const B = require("./lib/boards");
const VI = require("./lib/vipinfo");
const T = require("./lib/tickets");
const VIS = require("./lib/visit");
const ACT = require("./lib/activities");
const MAIL = require("./lib/mailer");
const SMS = require("./lib/sms");
const PAY = require("./lib/payments");
const PDF = require("./lib/ticket-pdf");
const STAFF = require("./lib/staff");
const ANTI = require("./lib/antibot");
const QUEUE = require("./lib/queue");
const OFF = require("./lib/offline");
const POOL = require("./lib/pdf-pool");
const RET = require("./lib/retention");
const { qrText, qrMatrix } = require("./lib/qr-art");
const QRCode = require("qrcode");

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const STAFF_PASSWORD = process.env.STAFF_PASSWORD || "";   // вход для сотрудников на входе (только сканер)
let TICKET_SECRET = process.env.TICKET_SECRET || "";     // ключ подписи кодов билетов; без него берётся из базы и не меняется
let SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  SESSION_SECRET = crypto.randomBytes(32).toString("hex");
  console.warn("SESSION_SECRET не задан: сессии админа сбросятся при перезапуске");
}
if (!ADMIN_PASSWORD) console.warn("ADMIN_PASSWORD не задан: вход в админ-панель отключён");
if (!STAFF_PASSWORD) console.warn("STAFF_PASSWORD не задан: сканер на входе отключён");

const HOLD_MIN = Math.min(60, Math.max(5, Number(process.env.PAYMENT_HOLD_MIN) || 15));   // сколько минут места держатся за неоплаченным заказом
const HOLD_MS = process.env.PAYMENT_HOLD_SEC ? Math.max(1, Number(process.env.PAYMENT_HOLD_SEC)) * 1000 : HOLD_MIN * 60e3;   // PAYMENT_HOLD_SEC — только для тестов
const CONFIRM_HOLD_MS = 10 * 60e3;   // после «Оплатить» бронь держится, пока банк проводит платёж и 3-D Secure
// заказ: pending (ждёт оплату, места заняты) → paid | failed | expired; paid → cancelled; оплата после потери мест → refund_needed
const ACTIVE = new Set(["paid", "pending"]);
let state = { matches: [], orders: [], boards: B.defaultBoards(), vipInfo: VI.defaultInfo(), visit: VIS.defaultVisit(), validators: [], scans: [] };
const mediaIds = new Map();   // id картинки -> время загрузки
const mediaHas = id => mediaIds.has(id);
const ticketIndex = new Map();     // код билета -> заказ
const soldByMatch = new Map();   // matchId -> Set(индексы мест из оплаченных, не отменённых заказов)

const vipSold = new Map();         // matchId -> Map(ложа -> Set(номера мест))
function addVipSold(matchId, box, nos) {
  let mm = vipSold.get(matchId);
  if (!mm) vipSold.set(matchId, mm = new Map());
  let set = mm.get(box);
  if (!set) mm.set(box, set = new Set());
  nos.forEach(n => set.add(n));
}
const vipSoldSet = (matchId, box) => { const mm = vipSold.get(matchId); return (mm && mm.get(box)) || new Set(); };

function rebuildIndex() {
  soldByMatch.clear(); vipSold.clear(); ticketIndex.clear();
  for (const o of state.orders) {
    for (const tk of o.tickets || []) ticketIndex.set(tk.code, o);
    if (!ACTIVE.has(o.status)) continue;
    let set = soldByMatch.get(o.matchId);
    if (!set) soldByMatch.set(o.matchId, set = new Set());
    for (const s of o.seats) set.add(s.i);
    for (const v of o.vip || []) addVipSold(o.matchId, v.box, v.seats);
  }
}
function publicVip(m) {
  const out = {}, def = L.defaultVip();
  for (const n of L.VIP_NAMES) {
    const v = (m.vip && m.vip[n]) || def[n];
    out[n] = { open: v.open && v.seats > 0, seats: v.seats, mode: v.mode, seatPrice: v.seatPrice, boxPrice: L.vipWholePrice(v), sold: [...vipSoldSet(m.id, n)].sort((a, b) => a - b) };
  }
  return out;
}
const realSold = id => soldByMatch.get(id) || new Set();
const findMatch = id => state.matches.find(m => m.id === id);
const mediaUrl = id => (id ? "/media/" + id : null);
const publicBase = req => (process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/+$/, "") : `${req.protocol}://${req.get("host")}`);
const publicInfo = m => ({ id: m.id, title: m.title, home: m.home, away: m.away, venue: m.venue, startsAt: m.startsAt, status: m.status,
  awayLogo: mediaUrl(m.awayLogo), cubeImage: mediaUrl(m.cubeImage), cubeInfo: m.cubeInfo !== false,
  queue: { enabled: !!(m.queue && m.queue.enabled), perMinute: m.queue ? m.queue.perMinute : 0 },
  salesOpen: m.status === "on_sale" && PAY.configured() });

function soldUnion(m) {
  const set = new Set(realSold(m.id));
  for (const i of L.demoSoldSet(m)) set.add(i);
  return set;
}

function matchStats(m) {
  const closed = new Set(m.closedSectors);
  let capacity = 0;
  for (const s of L.SEATS) if (!s.flag && !closed.has(s.sector)) capacity++;
  let orders = 0, revenue = 0, pending = 0;
  for (const o of state.orders) {
    if (o.matchId !== m.id) continue;
    if (o.status === "pending") pending++;
    if (o.status !== "paid") continue;
    orders++; revenue += o.total;
  }
  const bySector = {};
  for (const i of soldUnion(m)) { const n = L.SEATS[i].sector; bySector[n] = (bySector[n] || 0) + 1; }
  let vipSoldCount = 0;
  for (const n of L.VIP_NAMES) {
    const v = m.vip && m.vip[n];
    if (v && v.open) capacity += v.seats;
    const c = vipSoldSet(m.id, n).size;
    vipSoldCount += c;
    if (c) bySector[n] = c;
  }
  return { capacity, soldReal: realSold(m.id).size + vipSoldCount, soldDemo: L.demoSoldSet(m).size, orders, pending, revenue, bySector };
}

// ---------- сессии админа ----------
const sign = payload => crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
function makeToken() {
  const payload = String(Date.now() + 12 * 3600 * 1000);
  return payload + "." + sign(payload);
}
function validToken(token) {
  if (typeof token !== "string") return false;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !/^\d+$/.test(payload)) return false;
  const good = Buffer.from(sign(payload)), got = Buffer.from(sig);
  return good.length === got.length && crypto.timingSafeEqual(good, got) && Number(payload) > Date.now();
}
function cookieOf(req, name) {
  for (const part of (req.headers.cookie || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return "";
}
function sameSecret(input, expected) {
  if (!expected || typeof input !== "string") return false;
  const a = crypto.createHash("sha256").update(input).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
const passwordOk = input => sameSecret(input, ADMIN_PASSWORD);

// ---------- ограничение частоты ----------
const hits = new Map();
// keyOf: по чему считать (по умолчанию по IP). Для опросов лучше по заказу или сессии: за одним IP сидят многие.
function limiter(name, max, windowMs, keyOf = req => req.ip) {
  return (req, res, next) => {
    const key = name + "|" + keyOf(req), now = Date.now();
    const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (arr.length >= max) return res.status(429).json({ error: "too_many_requests" });
    arr.push(now); hits.set(key, arr);
    next();
  };
}
setInterval(() => { const now = Date.now(); for (const [k, arr] of hits) { if (!arr.some(t => now - t < 3600e3)) hits.delete(k); } }, 600e3).unref();
// лимит заказов на одну сессию покупателя: не больше 6 в минуту
const sessHits = new Map();
function sessionAllow(sessHash, now = Date.now()) {
  const arr = (sessHits.get(sessHash) || []).filter(t => now - t < 60e3);
  if (arr.length >= 6) return false;
  arr.push(now); sessHits.set(sessHash, arr);
  return true;
}

// ---------- приложение ----------
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  next();
});
app.use("/api", (req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
const smallJson = express.json({ limit: "100kb" });
app.use((req, res, next) => (req.path === "/api/admin/media" ? next() : smallJson(req, res, next)));

// защита от межсайтовых запросов: у изменяющих запросов Origin должен совпадать с хостом
app.use("/api", (req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD") return next();
  const origin = req.headers.origin;
  if (origin) {
    let host = "";
    try { host = new URL(origin).host; } catch (_) { /* ignore */ }
    if (host !== req.headers.host) return res.status(403).json({ error: "bad_origin" });
  }
  next();
});

app.get("/healthz", (req, res) => res.json({ ok: true, store: store.mode() }));

// ---------- публичное API ----------
app.get("/api/matches", (req, res) => {
  const list = state.matches.filter(m => m.status !== "draft").sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map(publicInfo);
  res.json({ matches: list, paymentMode: PAY.mode(), paymentReady: PAY.configured(), holdMinutes: Math.max(1, Math.round(HOLD_MS / 60e3)) });
});

app.get("/api/matches/:id/state", (req, res) => {
  const m = findMatch(req.params.id);
  if (!m || m.status === "draft") return res.status(404).json({ error: "not_found" });
  res.json({
    match: publicInfo(m),
    tiers: m.tiers,
    sectorPrices: m.sectorPrices,
    closedSectors: m.closedSectors,
    maxSeatsPerOrder: m.maxSeatsPerOrder,
    sold: [...soldUnion(m)],
    vip: publicVip(m),
    serverTime: new Date().toISOString(),
  });
});

// доступность по секторам для схемы арены: сколько мест свободно и диапазон цен
function sectorSummary(m) {
  const sold = soldUnion(m), closed = new Set(m.closedSectors), out = {};
  for (const n of L.SECTOR_NAMES) out[n] = { tier: L.SECTORS[n].tier, total: 0, free: 0, minPrice: null, maxPrice: null, closed: closed.has(n) };
  L.SEATS.forEach((s, i) => {
    const e = out[s.sector];
    if (!e || s.flag) return;
    e.total++;
    if (closed.has(s.sector) || sold.has(i)) return;
    const price = L.seatPrice(m, s);
    e.free++;
    e.minPrice = e.minPrice === null ? price : Math.min(e.minPrice, price);
    e.maxPrice = e.maxPrice === null ? price : Math.max(e.maxPrice, price);
  });
  return { sectors: out, vip: publicVip(m) };
}
app.get("/api/matches/:id/sectors", (req, res) => {
  const m = findMatch(req.params.id);
  if (!m || m.status === "draft") return res.status(404).json({ error: "not_found" });
  res.json(sectorSummary(m));
});
app.get("/api/visit", (req, res) => res.json({ visit: state.visit }));
app.get("/api/matches/:id/activities", (req, res) => {
  const m = findMatch(req.params.id);
  if (!m || m.status === "draft") return res.status(404).json({ error: "not_found" });
  res.json({ activities: m.activities || [], kinds: ACT.KINDS });
});

// вызов перед заказом: браузер решает одну задачу (около секунды), бот тратит на это вычисления на каждый заказ
app.get("/api/challenge", limiter("challenge", Number(process.env.CHALLENGE_RATE_LIMIT) || 1200, 60e3), (req, res) => {
  ANTI.ensureSession(req, res);
  res.json(ANTI.newChallenge(16));
});

// очередь ожидания: пустит ли нас уже, а если нет — где мы в очереди
app.get("/api/matches/:id/queue", limiter("queue", 60, 60e3, req => ANTI.parseCookies(req.headers.cookie).fc_sess || req.ip), (req, res) => {
  const m = findMatch(req.params.id);
  if (!m || m.status === "draft") return res.status(404).json({ error: "not_found" });
  if (!(m.queue && m.queue.enabled)) return res.json({ enabled: false, admitted: true });
  const sess = ANTI.ensureSession(req, res);
  res.json({ enabled: true, perMinute: m.queue.perMinute, ...QUEUE.status(m.id, sess) });
});

const PHONE_RE = /^\+?\d[\d\s()-]{9,19}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

// лимит по IP щадящий: за одним мобильным IP может сидеть много честных покупателей. Основной лимит — по сессии.
app.post("/api/matches/:id/orders", limiter("order", Number(process.env.ORDER_RATE_LIMIT) || 1200, 60e3), async (req, res) => {
  const m = findMatch(req.params.id);
  if (!m || m.status === "draft") return res.status(404).json({ error: "not_found" });
  if (m.status !== "on_sale") return res.status(409).json({ error: "sales_closed" });

  const b = req.body || {};
  const name = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ") : "";
  const phone = typeof b.phone === "string" ? b.phone.trim() : "";
  const email = typeof b.email === "string" ? b.email.trim() : "";
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: "bad_name" });
  if (!PHONE_RE.test(phone)) return res.status(400).json({ error: "bad_phone" });
  if (!email || email.length > 120 || !EMAIL_RE.test(email)) return res.status(400).json({ error: "bad_email" });
  if (b.consent !== true) return res.status(400).json({ error: "consent_required" });
  if (!PAY.configured()) return res.status(503).json({ error: "payment_unavailable" });
  const sessHash = ANTI.ensureSession(req, res);
  const nowMs = Date.now();
  if (typeof b.website === "string" && b.website.trim()) return res.status(400).json({ error: "bad_request" });   // скрытое поле: люди его не заполняют, боты — да
  if (!ANTI.checkPow(b.pow && b.pow.id, b.pow && b.pow.nonce, nowMs)) return res.status(403).json({ error: "bad_challenge" });
  if (!sessionAllow(sessHash, nowMs)) return res.status(429).json({ error: "too_many_requests" });
  if (m.queue && m.queue.enabled && !QUEUE.isAdmitted(m.id, sessHash, nowMs)) return res.status(403).json({ error: "queue_required" });
  const ids = Array.isArray(b.seats) ? b.seats : [];
  const vipReq = Array.isArray(b.vip) ? b.vip : [];
  if (!ids.every(i => Number.isInteger(i) && i >= 0 && i < L.SEATS.length) || new Set(ids).size !== ids.length || vipReq.length > L.VIP_NAMES.length)
    return res.status(400).json({ error: "bad_seats" });

  // VIP-ложи: по местам или целиком, по правилам ложи в этом матче
  const vipItems = [], seenBox = new Set();
  let vipSeatCount = 0, wholeCount = 0;
  for (const r of vipReq) {
    if (!r || !L.VIP_NAMES.includes(r.box) || seenBox.has(r.box)) return res.status(400).json({ error: "bad_vip" });
    seenBox.add(r.box);
    const v = m.vip && m.vip[r.box];
    if (!v || !v.open || v.seats < 1) return res.status(409).json({ error: "not_available", vip: [r.box] });
    if (r.whole === true) {
      if (v.mode === "seats") return res.status(409).json({ error: "vip_mode", vip: [r.box] });
      wholeCount++;
      vipItems.push({ box: r.box, whole: true, seats: Array.from({ length: v.seats }, (_, k) => k + 1), price: L.vipWholePrice(v) });
    } else {
      const nos = r.seats;
      if (!Array.isArray(nos) || nos.length < 1 || !nos.every(n => Number.isInteger(n) && n >= 1 && n <= v.seats) || new Set(nos).size !== nos.length)
        return res.status(400).json({ error: "bad_vip" });
      if (v.mode === "whole") return res.status(409).json({ error: "vip_mode", vip: [r.box] });
      vipSeatCount += nos.length;
      vipItems.push({ box: r.box, whole: false, seats: [...nos].sort((x, y) => x - y), price: v.seatPrice * nos.length });
    }
  }
  if (ids.length + vipItems.length < 1 || ids.length + vipSeatCount > m.maxSeatsPerOrder || wholeCount > 2)
    return res.status(400).json({ error: "bad_seats" });
  const wantSeats = ids.length + vipItems.filter(v => !v.whole).reduce((a, v) => a + v.seats.length, 0);
  const limitErr = ANTI.buyerLimitError({ orders: state.orders, matchId: m.id, sessHash, phone, email, seats: wantSeats, now: nowMs });
  if (limitErr) return res.status(429).json({ error: limitErr });

  const closed = new Set(m.closedSectors), sold = soldUnion(m);
  const taken = [], closedSeats = [], vipTaken = [];
  for (const i of ids) {
    const s = L.SEATS[i];
    if (closed.has(s.sector) || s.flag) closedSeats.push(i);
    else if (sold.has(i)) taken.push(i);
  }
  for (const it of vipItems) {
    const soldBox = vipSoldSet(m.id, it.box);
    if (it.seats.some(n => soldBox.has(n))) vipTaken.push(it.box);
  }
  if (closedSeats.length) return res.status(409).json({ error: "not_available", seats: closedSeats });
  if (taken.length || vipTaken.length) return res.status(409).json({ error: "seat_taken", seats: taken, vip: vipTaken });

  const seats = ids.map(i => { const s = L.SEATS[i]; return { i, sector: s.sector, row: s.row, seat: s.seat, price: L.seatPrice(m, s) }; });
  const total = seats.reduce((a, s) => a + s.price, 0) + vipItems.reduce((a, v) => a + v.price, 0);
  const now = new Date(), base = publicBase(req);
  const order = {
    id: "FC-" + crypto.randomBytes(4).toString("hex").toUpperCase(),
    matchId: m.id, seats, vip: vipItems, total,
    name, phone, email, sessHash, status: "pending", createdAt: now.toISOString(), consentAt: now.toISOString(),
    accessKey: crypto.randomBytes(16).toString("hex"), base, tickets: [],
    payment: { provider: PAY.mode(), status: "new", token: crypto.randomBytes(12).toString("hex"), expiresAt: new Date(now.getTime() + HOLD_MS).toISOString() },
  };
  // места держатся за заказом, пока идёт оплата; билеты выпускаются только после подтверждения оплаты
  state.orders.push(order);
  rebuildIndex();
  try {
    await store.save(state);
  } catch (err) {
    state.orders.pop(); rebuildIndex();
    console.error("order save failed:", err.message);
    return res.status(503).json({ error: "storage_unavailable" });
  }
  try {
    order.payment.url = await PAY.createPayment({ order, base });
  } catch (err) {
    console.error(`платёж для ${order.id} не создан:`, err.message);
    order.status = "failed"; order.payment.status = "error"; order.payment.error = String(err.message).slice(0, 200);
    rebuildIndex();
    await store.save(state).catch(e => console.error("save failed order:", e.message));
    return res.status(502).json({ error: "payment_unavailable" });
  }
  await store.save(state).catch(err => console.error("save pay url:", err.message));
  res.status(201).json({ orderId: order.id, total, seats, vip: vipItems, status: order.status, payUrl: order.payment.url,
    orderUrl: orderUrl(order), expiresAt: order.payment.expiresAt });
});

// ---------- оплата: подтверждение, истечение брони, страница заказа ----------
const orderUrl = o => `${o.base || ""}/order/${o.id}/${o.accessKey}`;
const PROCESSING = new Set(["new", "processed", "threeds_waiting", "threeds_received", "holded", "retry", "authorized"]);
const DECLINED = new Set(["failed", "error", "canceled"]);

// места заказа заняты кем-то ещё (нужно, если оплата пришла после того, как бронь истекла)
function seatsConflict(o) {
  const m = findMatch(o.matchId);
  if (!m) return true;
  const taken = new Set(L.demoSoldSet(m)), vipTaken = new Map();
  for (const x of state.orders) {
    if (x === o || x.matchId !== o.matchId || !ACTIVE.has(x.status)) continue;
    x.seats.forEach(s => taken.add(s.i));
    for (const v of x.vip || []) { if (!vipTaken.has(v.box)) vipTaken.set(v.box, new Set()); v.seats.forEach(n => vipTaken.get(v.box).add(n)); }
  }
  const closed = new Set(m.closedSectors);
  if (o.seats.some(s => taken.has(s.i) || closed.has(s.sector))) return true;
  return (o.vip || []).some(v => v.seats.some(n => vipTaken.has(v.box) && vipTaken.get(v.box).has(n)));
}

// Применяет статус платежа к заказу. p: { code, transactionId, maskedPan, amount, ips }
async function applyPayment(o, p) {
  const code = String(p.code || "");
  const prev = JSON.stringify({ status: o.status, payment: o.payment });
  o.payment = { ...o.payment, status: code || o.payment.status, updatedAt: new Date().toISOString(),
    transactionId: p.transactionId ?? o.payment.transactionId, maskedPan: p.maskedPan || o.payment.maskedPan, ips: p.ips || o.payment.ips };
  let paidNow = false;
  if (code === "success") {
    if (o.status === "paid") { /* повторный callback */ }
    else if (p.amount !== undefined && p.amount !== null && Math.round(Number(p.amount)) !== o.total) {
      o.status = "refund_needed"; o.payment.problem = `сумма оплаты ${p.amount} не совпадает с заказом ${o.total}`;
    } else if (o.status === "cancelled" || o.status === "refund_needed" || ((o.status === "expired" || o.status === "failed") && seatsConflict(o))) {
      o.status = "refund_needed"; o.payment.problem = "оплата пришла, когда места уже недоступны";
    } else {
      o.status = "paid"; o.paidAt = new Date().toISOString();
      o.tickets = T.issueTickets(o, TICKET_SECRET);
      paidNow = true;
    }
  } else if (DECLINED.has(code) && o.status === "pending") {
    o.status = "failed";
  } else if ((code === "refund" || code === "refund_waiting") && o.status === "paid") {
    o.status = "cancelled"; o.cancelledAt = new Date().toISOString(); o.cancelReason = "возврат оплаты";
  }
  if (JSON.stringify({ status: o.status, payment: o.payment }) === prev) return o;
  rebuildIndex();
  await store.save(state);
  if (paidNow) deliverTickets(o);
  return o;
}

// Проверка перед списанием (confirm_url Tarlan): деньги списываются, только если места всё ещё за этим заказом.
// Бронь продлевается на время работы банка. Если бронь истекла, а места свободны, заказ снова занимает их.
// Без подписи Tarlan только отвечаем, ничего не меняя.
async function confirmOrder(o, signed) {
  const now = Date.now(), until = t => new Date(t).getTime();
  if (o.status !== "pending" && o.payment && o.payment.cancelledByBuyer) return { ok: false, reason: "cancelled_by_buyer" };
  const timedOut = o.status === "pending" && until(o.payment.expiresAt) <= now;
  if (o.status === "pending" && !timedOut) {
    if (signed) {
      o.payment.expiresAt = new Date(Math.max(until(o.payment.expiresAt), now + CONFIRM_HOLD_MS)).toISOString();
      o.payment.confirmedAt = new Date(now).toISOString();
      await store.save(state);
    }
    return { ok: true };
  }
  if (!["expired", "failed"].includes(o.status) && !timedOut) return { ok: false, reason: o.status === "paid" ? "already_paid" : "not_payable" };
  const m = findMatch(o.matchId);
  if (!signed || !m || m.status !== "on_sale") return { ok: false, reason: "hold_expired" };
  if (seatsConflict(o)) return { ok: false, reason: "seats_taken" };
  o.status = "pending";
  o.payment.expiresAt = new Date(now + CONFIRM_HOLD_MS).toISOString();
  o.payment.confirmedAt = new Date(now).toISOString();
  o.payment.revived = true;
  rebuildIndex();
  await store.save(state);
  return { ok: true };
}

// бронь без оплаты снимается по истечении времени; в боевом режиме перед этим спрашиваем статус у Tarlan
async function sweepPending() {
  const now = Date.now();
  let changed = false;
  for (const o of state.orders) {
    if (o.status !== "pending" || !o.payment || new Date(o.payment.expiresAt).getTime() > now) continue;
    if (o.payment.provider === "tarlan") {
      try {
        const s = await PAY.checkStatus(o.id);
        if (s && s.code && s.code !== o.payment.status) { await applyPayment(o, s); if (o.status !== "pending") continue; }
        if (s && PROCESSING.has(s.code) && s.code !== "new" && now - new Date(o.payment.expiresAt).getTime() < 15 * 60e3) continue;   // клиент ещё платит
      } catch (err) { console.error(`статус оплаты ${o.id}:`, err.message); continue; }
    }
    o.status = "expired"; o.payment.status = o.payment.status === "new" ? "expired" : o.payment.status;
    changed = true;
  }
  if (changed) { rebuildIndex(); await store.save(state).catch(err => console.error("save sweep:", err.message)); }
}

function orderByKey(id, key) {
  const o = state.orders.find(x => x.id === id);
  return o && o.accessKey && sameSecret(String(key || ""), o.accessKey) ? o : null;
}
const maskEmail = e => (e ? e.replace(/^(.{1,2})[^@]*(@.*)$/, "$1•••$2") : "");
const maskPhone = p => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 6 ? `+${d.slice(0, 1)} ••• ••• ${d.slice(-4, -2)} ${d.slice(-2)}` : ""; };
function orderView(o) {
  const m = findMatch(o.matchId);
  const paid = o.status === "paid";
  return {
    id: o.id, status: o.status, total: o.total, createdAt: o.createdAt, paidAt: o.paidAt || null,
    expiresAt: o.payment && o.payment.expiresAt, payUrl: o.status === "pending" && o.payment ? o.payment.url : null,
    cancelledByBuyer: !!(o.payment && o.payment.cancelledByBuyer),
    paymentMode: o.payment ? o.payment.provider : "demo", maskedPan: o.payment && o.payment.maskedPan || null,
    holder: o.name, email: maskEmail(o.email), phone: maskPhone(o.phone),
    items: [...o.seats.map(s => ({ label: `Сектор ${s.sector} · ряд ${s.row} · место ${s.seat}`, price: s.price })),
      ...(o.vip || []).map(v => ({ label: v.whole ? `${v.box} · ложа целиком (${v.seats.length} гостей)` : `${v.box} · места ${v.seats.join(", ")}`, price: v.price }))],
    tickets: paid ? o.tickets.map(tk => ({ code: tk.code, label: tk.label, url: `/t/${tk.code}`, status: ticketStatus(o, tk) })) : [],
    pdfUrl: paid ? `/api/orders/${o.id}/${o.accessKey}/tickets.pdf` : null,
    delivery: o.delivery || null,
    match: m ? { id: m.id, title: m.title, venue: m.venue, startsAt: m.startsAt } : null,
    support: { phone: state.visit.supportPhone, email: state.visit.supportEmail },
  };
}

app.get("/order/:id/:key", (req, res) => res.sendFile(path.join(__dirname, "public", "order.html")));
app.get("/api/orders/:id/:key", limiter("order-view", 60, 60e3, req => req.params.id), async (req, res) => {
  const o = orderByKey(req.params.id, req.params.key);
  if (!o) return res.status(404).json({ error: "not_found" });
  // вернулись с оплаты раньше callback: спрашиваем Tarlan сами, не чаще раза в 5 секунд
  if (o.status === "pending" && o.payment.provider === "tarlan" && Date.now() - (o.payment.checkedAt || 0) > 5000) {
    o.payment.checkedAt = Date.now();
    try { const s = await PAY.checkStatus(o.id); if (s && s.code) await applyPayment(o, s); }
    catch (err) { console.error(`статус оплаты ${o.id}:`, err.message); }
  }
  res.json(orderView(o));
});
app.get("/api/orders/:id/:key/tickets.pdf", limiter("pdf", 300, 60e3), async (req, res) => {
  const o = orderByKey(req.params.id, req.params.key);
  if (!o || o.status !== "paid") return res.status(404).json({ error: "not_found" });
  sendPdf(res, await ticketsPdf(o, o.tickets), `FC-Semey-${o.id}.pdf`);
});

// покупатель снимает неоплаченную бронь сам: места и лимиты освобождаются сразу, оплатить уже нельзя
app.post("/api/orders/:id/:key/cancel", limiter("order-cancel", 10, 60e3, req => req.params.id), async (req, res) => {
  const o = orderByKey(req.params.id, req.params.key);
  if (!o) return res.status(404).json({ error: "not_found" });
  if (o.status !== "pending") return res.status(409).json({ error: "not_pending", status: o.status });
  o.status = "expired";
  o.payment = { ...o.payment, status: "cancelled", cancelledByBuyer: true, cancelledAt: new Date().toISOString() };
  rebuildIndex();
  await store.save(state);
  res.json(orderView(o));
});

// callback Tarlan Payments: подпись проверяется; без неё в боевом режиме статус перепроверяется запросом в Tarlan
app.post("/api/payments/tarlan/callback", async (req, res) => {
  const body = req.body || {};
  const o = state.orders.find(x => x.id === String(body.project_reference_id || ""));
  let info = null;
  if (PAY.verifyCallback(body, req.headers.authorization)) {
    info = { code: body.status_code, transactionId: body.transaction_id, maskedPan: body.masked_pan, amount: body.amount, ips: body.ips };
  } else if (o && PAY.mode() === "tarlan") {
    try { info = await PAY.checkStatus(o.id); } catch (err) { console.error("callback recheck:", err.message); return res.status(503).json({ error: "recheck_failed" }); }
  }
  if (!info) return res.status(401).json({ error: "bad_signature" });
  if (!o) return res.json({ ok: false, error: "order_not_found" });
  try { await applyPayment(o, info); } catch (err) { console.error("apply payment:", err.message); return res.status(503).json({ error: "storage_unavailable" }); }
  res.json({ ok: true, status: o.status });
});

const CONFIRM_TEXT = { already_paid: "Заказ уже оплачен", not_payable: "Заказ отменён", hold_expired: "Бронь истекла", seats_taken: "Места уже купили" };
app.get("/api/payments/tarlan/confirm", async (req, res) => {
  const q = Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, String(v)]));
  const ref = q.project_reference_id || "";
  const o = state.orders.find(x => x.id === ref);
  if (!o) return res.json({ id: ref, status: "not_found", message: "Заказ не найден", is_payble: false });
  const signed = PAY.verifyCallback(q, req.headers.authorization);
  if (!signed && PAY.mode() === "tarlan") console.warn(`confirm ${ref}: подпись не совпала`);
  let c;
  try { c = await confirmOrder(o, signed); } catch (err) { console.error("confirm:", err.message); return res.status(503).json({ error: "storage_unavailable" }); }
  res.json({ id: o.id, status: o.status, message: c.ok ? "Места за заказом, можно оплачивать" : CONFIRM_TEXT[c.reason] || c.reason, is_payble: c.ok });
});

// тестовая оплата: страница как форма Tarlan, кнопки «Оплатить» и «Отказ»; работает только без боевого Tarlan
function testPayOrder(req) {
  if (PAY.mode() !== "test") return null;
  const o = state.orders.find(x => x.id === req.params.id);
  return o && o.payment && o.payment.provider === "test" && sameSecret(String(req.params.token || ""), o.payment.token) ? o : null;
}
app.get("/pay/test/:id/:token", (req, res) => res.sendFile(path.join(__dirname, "public", "pay-test.html")));
app.get("/api/pay/test/:id/:token", (req, res) => {
  const o = testPayOrder(req);
  if (!o) return res.status(404).json({ error: "not_found" });
  const m = findMatch(o.matchId);
  res.json({ orderId: o.id, amount: o.total, status: o.status, description: `Билеты: ${m ? m.title : ""}`, expiresAt: o.payment.expiresAt, returnUrl: orderUrl(o) });
});
app.post("/api/pay/test/:id/:token", limiter("testpay", 30, 60e3), async (req, res) => {
  const o = testPayOrder(req);
  if (!o) return res.status(404).json({ error: "not_found" });
  const result = req.body && req.body.result === "success" ? "success" : "failed";
  // форма Tarlan может оставаться открытой и после конца брони: оплатить можно, только если места ещё свободны
  if (o.status !== "pending" && o.status !== "expired") return res.status(409).json({ error: "not_pending", status: o.status, returnUrl: orderUrl(o) });
  if (result === "failed" && o.status === "expired") return res.json({ status: o.status, returnUrl: orderUrl(o) });
  if (result === "success") {
    let c;
    try { c = await confirmOrder(o, true); } catch (err) { console.error("test confirm:", err.message); return res.status(503).json({ error: "storage_unavailable" }); }
    if (!c.ok) return res.json({ status: o.status, declined: c.reason, returnUrl: orderUrl(o) });
  }
  const cb = PAY.testCallback(o, result);
  if (!PAY.verifyCallback(cb.body, cb.auth)) return res.status(500).json({ error: "signature" });
  try { await applyPayment(o, { code: cb.body.status_code, transactionId: cb.body.transaction_id, maskedPan: cb.body.masked_pan, amount: cb.body.amount, ips: cb.body.ips }); }
  catch (err) { console.error("test pay:", err.message); return res.status(503).json({ error: "storage_unavailable" }); }
  res.json({ status: o.status, returnUrl: orderUrl(o) });
});

// ---------- рекламные борты и картинки ----------
// ---------- билеты: выдача, ссылки, вход ----------
const tierOf = sec => (L.SECTORS[sec] ? L.SECTORS[sec].tier : "upper");
const ticketBase = o => process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/+$/, "") : (o.base || "");
// PDF считается в фоновом потоке (lib/pdf-pool.js); маршрут и входы подготавливаем здесь, потому что поток получает только данные
function ticketsPdf(o, tickets) {
  const m = findMatch(o.matchId) || { title: "Матч", startsAt: o.createdAt, venue: "" };
  const v = state.visit;
  const prepared = tickets.map(tk => {
    const place = T.placeOf(tk);
    const sector = place.kind === "seat" ? place.sector : (VIS.VIP_SECTOR[place.box] || "*");
    return {
      code: tk.code, label: tk.label, place,
      route: VIS.routeFor(v, tk.label, tierOf),
      entrances: VIS.entrancesFor(v, sector).map(e => e.name),
      tier: place.kind === "seat" ? tierOf(place.sector) : "upper",
    };
  });
  return POOL.render(prepared, { match: m, visit: v, base: ticketBase(o), order: { id: o.id, name: o.name } });
}
function sendPdf(res, buf, filename) {
  res.set({ "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store" });
  res.send(buf);
}
// после оплаты: письмо с PDF и SMS со ссылкой на заказ. Ошибки не мешают покупке: билеты всегда есть на странице заказа.
// Повторы: если письмо или SMS не ушли, пробуем ещё через 1, 5 и 30 минут (проверяет фоновый цикл).
const RETRY_MS = [60e3, 5 * 60e3, 30 * 60e3];
const DONE = new Set(["sent", "logged", "skipped"]);
const inDelivery = new Set();
async function deliverTickets(order) {
  if (inDelivery.has(order.id) || order.erasedAt) return order.delivery || null;
  inDelivery.add(order.id);
  try {
    const m = findMatch(order.matchId);
    const base = ticketBase(order), link = orderUrl(order);
    const prev = order.delivery || {};
    const delivery = { email: prev.email || "pending", sms: prev.sms || "pending", attempts: (prev.attempts || 0) + 1, at: new Date().toISOString(), nextTry: null };
    if (!DONE.has(delivery.email)) {
      try {
        const pdf = MAIL.enabled() ? await ticketsPdf(order, order.tickets) : null;
        delivery.email = await MAIL.sendTickets({ to: order.email, order, match: m, tickets: order.tickets, base, orderUrl: link, pdf, qrText, pretty: T.pretty, replyTo: state.visit.supportEmail || undefined });
      } catch (err) { delivery.email = "failed"; console.error(`письмо по ${order.id} не отправлено:`, err.message); }
    }
    if (!DONE.has(delivery.sms)) {
      try {
        delivery.sms = await SMS.send(order.phone, SMS.ticketsText({ orderId: order.id, title: m ? m.title : "", link }));
      } catch (err) { delivery.sms = "failed"; console.error(`SMS по ${order.id} не отправлено:`, err.message); }
    }
    const failed = !DONE.has(delivery.email) || !DONE.has(delivery.sms);
    if (failed && delivery.attempts <= RETRY_MS.length) delivery.nextTry = new Date(Date.now() + RETRY_MS[delivery.attempts - 1]).toISOString();
    order.delivery = delivery;
    try { await store.save(state); } catch (err) { console.error("save delivery:", err.message); }
    return delivery;
  } finally {
    inDelivery.delete(order.id);
  }
}
function retryDeliveries(now = Date.now()) {
  for (const o of state.orders) {
    if (o.status === "paid" && o.delivery && o.delivery.nextTry && Date.parse(o.delivery.nextTry) <= now && !o.erasedAt) {
      deliverTickets(o).catch(err => console.error("повтор отправки:", err.message));
    }
  }
}
function ticketOf(code) {
  const c = T.verify(code, TICKET_SECRET);
  const o = c ? ticketIndex.get(c) : null;
  const tk = o ? o.tickets.find(x => x.code === c) : null;
  return tk ? { o, t: tk, m: findMatch(o.matchId) || null } : null;
}
const ticketStatus = (o, tk) => (o.status !== "paid" ? "cancelled" : tk.usedAt ? "used" : "valid");
function ticketView({ o, t: tk, m }) {
  const place = T.placeOf(tk);
  const sector = place.kind === "seat" ? place.sector : VIS.VIP_SECTOR[place.box] || "*";
  const v = state.visit;
  return {
    code: tk.code, label: tk.label, status: ticketStatus(o, tk), place,
    tier: place.kind === "vip" ? "vip" : place.kind === "seat" ? tierOf(place.sector) : null,
    entrances: VIS.entrancesFor(v, sector).map(e => e.name),
    route: VIS.routeFor(v, tk.label, tierOf), usedAt: tk.usedAt, usedBy: tk.usedBy, usedStaff: tk.usedStaff || null, orderId: o.id, holder: o.name,
    match: m ? { id: m.id, title: m.title, home: m.home, away: m.away, venue: m.venue, startsAt: m.startsAt } : null,
    venue: { name: v.venueName, address: v.address, doorsOpen: v.doorsOpen }, support: { phone: v.supportPhone, email: v.supportEmail, site: v.site },
  };
}
app.get("/t/:code", (req, res) => res.sendFile(path.join(__dirname, "public", "ticket.html")));
app.get("/api/tickets/:code", limiter("ticket", 60, 60e3, req => req.params.code), (req, res) => {
  const x = ticketOf(req.params.code);
  if (!x) return res.status(404).json({ error: "not_found" });
  const m = qrMatrix(qrText(publicBase(req), x.t.code));
  res.json({ ...ticketView(x), qr: { n: m.n, bits: m.bits, hole: m.hole }, pdfUrl: `/api/tickets/${x.t.code}/ticket.pdf` });
});
app.get("/api/tickets/:code/qr.png", async (req, res) => {
  const x = ticketOf(req.params.code);
  if (!x) return res.status(404).end();
  const png = await QRCode.toBuffer(qrText(publicBase(req), x.t.code), { type: "png", margin: 1, width: 320, errorCorrectionLevel: "M" });
  res.set("Content-Type", "image/png");
  res.send(png);
});
app.get("/api/tickets/:code/ticket.pdf", limiter("pdf", 300, 60e3), async (req, res) => {
  const x = ticketOf(req.params.code);
  if (!x || x.o.status !== "paid") return res.status(404).json({ error: "not_found" });
  sendPdf(res, await ticketsPdf(x.o, [x.t]), `FC-Semey-${T.pretty(x.t.code)}.pdf`);
});

// Сотрудники на входе: свой логин и пароль у каждого валидатора (создаёт админ) или общий STAFF_PASSWORD без логина.
// Токен хранит, кто вошёл; отключённый в админке валидатор теряет доступ сразу.
function makeStaffToken(vid) {
  const payload = `${Date.now() + 14 * 3600e3}~${vid}`;
  return payload + "." + sign("staff:" + payload);
}
function staffFromToken(token) {
  if (typeof token !== "string") return null;
  const i = token.lastIndexOf(".");
  if (i < 0) return null;
  const payload = token.slice(0, i), good = Buffer.from(sign("staff:" + payload)), got = Buffer.from(token.slice(i + 1));
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  const [exp, vid] = payload.split("~");
  if (!(Number(exp) > Date.now())) return null;
  if (vid === "shared") return STAFF_PASSWORD ? { id: "shared", name: "Общий вход" } : null;
  const v = state.validators.find(x => x.id === vid && x.active);
  return v ? { id: v.id, name: v.name } : null;
}
function requireStaff(req, res, next) {
  req.staff = staffFromToken(cookieOf(req, "fc_staff")) || (validToken(cookieOf(req, "fc_admin")) ? { id: "admin", name: "Администратор" } : null);
  if (!req.staff) return res.status(401).json({ error: "unauthorized" });
  next();
}
// перебор пароля: после 8 ошибок за 15 минут логин блокируется на 15 минут (даже с разных адресов)
const loginFails = new Map();   // ключ логина -> { n, first, lockUntil }
const LOGIN_LOCK = { max: 8, windowMs: 15 * 60e3, lockMs: 15 * 60e3 };
function loginLocked(key, now = Date.now()) {
  const f = loginFails.get(key);
  return !!f && f.lockUntil > now;
}
function loginFailed(key, now = Date.now()) {
  let f = loginFails.get(key);
  if (!f || now - f.first > LOGIN_LOCK.windowMs) f = { n: 0, first: now, lockUntil: 0 };
  f.n++;
  if (f.n >= LOGIN_LOCK.max) f.lockUntil = now + LOGIN_LOCK.lockMs;
  loginFails.set(key, f);
}
// общий пароль без логина — только если явно включён STAFF_SHARED_ENABLED=1 (по умолчанию выключен)
const SHARED_ON = process.env.STAFF_SHARED_ENABLED === "1" && !!STAFF_PASSWORD;
app.post("/api/staff/login", limiter("staff-login", 15, 10 * 60e3), async (req, res) => {
  const b = req.body || {};
  const login = typeof b.login === "string" ? b.login.trim().toLowerCase() : "";
  const key = login || "shared";
  if (loginLocked(key)) return res.status(429).json({ error: "locked" });
  let vid = null;
  if (login) {
    const v = state.validators.find(x => x.login === login && x.active);
    if (!v || !STAFF.checkPassword(v, b.password)) { loginFailed(key); return res.status(401).json({ error: "bad_password" }); }
    vid = v.id; v.lastLoginAt = new Date().toISOString();
    store.save(state).catch(err => console.error("save login:", err.message));
  } else {
    if (!SHARED_ON) return res.status(401).json({ error: "bad_password" });
    if (!sameSecret(b.password, STAFF_PASSWORD)) { loginFailed(key); return res.status(401).json({ error: "bad_password" }); }
    vid = "shared";
  }
  loginFails.delete(key);
  const secure = req.secure ? "; Secure" : "";
  res.set("Set-Cookie", `fc_staff=${encodeURIComponent(makeStaffToken(vid))}; HttpOnly; SameSite=Strict; Path=/api/staff; Max-Age=50400${secure}`);
  res.json({ ok: true });
});
app.post("/api/staff/logout", (req, res) => {
  res.set("Set-Cookie", "fc_staff=; HttpOnly; SameSite=Strict; Path=/api/staff; Max-Age=0");
  res.json({ ok: true });
});
app.get("/api/staff/me", requireStaff, (req, res) => {
  const matches = state.matches.filter(m => m.status !== "draft").sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map(m => ({ id: m.id, title: m.title, startsAt: m.startsAt, venue: m.venue, status: m.status }));
  res.json({ ok: true, staff: req.staff, matches });
});
// журнал проверок: последние 5000 сканирований, отказы сохраняются вместе со следующей записью
const SCAN_LOG_MAX = 5000;
let scanSaveTimer = null;
function logScan(entry) {
  state.scans.push(entry);
  if (state.scans.length > SCAN_LOG_MAX) state.scans.splice(0, state.scans.length - SCAN_LOG_MAX);
  store.appendScan(entry).catch(err => console.error("журнал не записан:", err.message));   // в базе каждая проверка — отдельная строка
}
function saveScansSoon() {   // в файловом режиме журнал пишется вместе с состоянием
  if (store.mode() !== "file" || scanSaveTimer) return;
  scanSaveTimer = setTimeout(() => { scanSaveTimer = null; store.save(state).catch(err => console.error("save scans:", err.message)); }, 5000);
}
app.post("/api/staff/checkin", requireStaff, limiter("checkin", 600, 60e3), async (req, res) => {
  const b = req.body || {};
  const match = findMatch(typeof b.matchId === "string" ? b.matchId : "");
  if (!match || match.status === "draft") return res.status(400).json({ error: "bad_match" });
  const gate = typeof b.gate === "string" ? b.gate.trim().slice(0, 30) : "";
  const x = ticketOf(b.code);
  const entry = { at: new Date().toISOString(), matchId: match.id, gate: gate || "вход", staff: req.staff.name, code: x ? x.t.code : null, label: x ? x.t.label : null };
  const reply = result => { logScan({ ...entry, result }); saveScansSoon(); return res.json({ result, ...(x ? { ticket: ticketView(x) } : {}) }); };
  if (!x) return reply("invalid");
  if (x.o.status !== "paid") return reply("cancelled");
  if (x.t.matchId !== match.id) return reply("wrong_match");
  if (x.t.usedAt) return reply("used");
  x.t.usedAt = entry.at; x.t.usedBy = gate || "вход"; x.t.usedStaff = req.staff.name;
  if (!await persist(res, null, () => { x.t.usedAt = null; x.t.usedBy = null; x.t.usedStaff = null; })) return;
  logScan({ ...entry, result: "ok" }); saveScansSoon();
  res.json({ result: "ok", ticket: ticketView(x) });
});

// ---------- офлайн-проверка: список билетов для телефона валидатора и приём проходов без связи ----------
const offlineDone = new Map();   // id прохода -> результат; уже принятые проходы не записываем повторно
const OFFLINE_KEEP = 20000;
app.get("/api/staff/packs/:matchId", requireStaff, limiter("pack", 30, 60e3), (req, res) => {
  const m = findMatch(req.params.matchId);
  if (!m || m.status === "draft") return res.status(404).json({ error: "not_found" });
  res.json(OFF.buildPack(state.orders, m.id, Date.now()));
});
app.post("/api/staff/sync", requireStaff, limiter("sync", 60, 60e3), async (req, res) => {
  const b = req.body || {};
  const match = findMatch(typeof b.matchId === "string" ? b.matchId : "");
  if (!match || match.status === "draft") return res.status(400).json({ error: "bad_match" });
  const list = Array.isArray(b.scans) ? b.scans.slice(0, 500) : [];
  const now = Date.now(), out = [], marked = [], logs = [], batch = new Set();
  for (const s of list) {
    const oid = s && typeof s.id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(s.id) ? s.id : null;
    if (!oid) { out.push({ id: null, result: "bad" }); continue; }
    if (offlineDone.has(oid)) { out.push({ id: oid, result: offlineDone.get(oid), again: true }); continue; }
    if (batch.has(oid)) { out.push({ id: oid, result: "duplicate" }); continue; }
    batch.add(oid);
    const at = OFF.clampAt(s.at, now);
    const gate = typeof s.gate === "string" ? s.gate.trim().slice(0, 30) : "";
    const x = ticketOf(typeof s.code === "string" ? s.code : "");
    const entry = { at, matchId: match.id, gate: gate || "вход", staff: req.staff.name, code: x ? x.t.code : null, label: x ? x.t.label : null, offline: true, oid };
    let result;
    if (!x) result = "invalid";
    else if (x.o.status !== "paid") result = "cancelled";
    else if (x.t.matchId !== match.id) result = "wrong_match";
    else if (x.t.usedAt) result = "used";
    else {
      x.t.usedAt = at; x.t.usedBy = entry.gate; x.t.usedStaff = req.staff.name;
      marked.push(x.t); result = "ok";
    }
    logs.push({ ...entry, result });
    out.push({ id: oid, result, usedAt: x && x.t.usedAt || null, usedBy: x && x.t.usedBy || null, usedStaff: x && x.t.usedStaff || null, label: x ? x.t.label : null });
  }
  if (marked.length || logs.length) {
    if (!await persist(res, null, () => { for (const t of marked) { t.usedAt = null; t.usedBy = null; t.usedStaff = null; } })) return;
  }
  for (const l of logs) {
    logScan(l);
    offlineDone.set(l.oid, l.result);
  }
  while (offlineDone.size > OFFLINE_KEEP) offlineDone.delete(offlineDone.keys().next().value);
  saveScansSoon();
  res.json({ results: out, serverTime: new Date().toISOString() });
});

const MIMES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
function sniffImage(b) {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}
function nextMatch() {
  const now = Date.now();
  const m = state.matches
    .filter(x => x.status === "on_sale" && new Date(x.startsAt).getTime() > now - 3 * 3600e3)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  return m ? { id: m.id, startsAt: m.startsAt, home: m.home, away: m.away, awayLogo: mediaUrl(m.awayLogo) } : null;
}
async function gcMedia() {
  try {
    const used = new Set();
    for (const s of state.boards.slides) if (s.imageId) used.add(s.imageId);
    for (const id of VI.mediaIdsOf(state.vipInfo)) used.add(id);
    for (const m of state.matches) { if (m.awayLogo) used.add(m.awayLogo); if (m.cubeImage) used.add(m.cubeImage); }
    const now = Date.now();
    for (const [id, created] of [...mediaIds]) {
      if (!used.has(id) && now - created > 15 * 60e3) { await store.deleteMedia(id); mediaIds.delete(id); }
    }
  } catch (err) { console.error("media gc:", err.message); }
}

app.get("/api/vip-info", (req, res) => res.json({ boxes: state.vipInfo }));

app.get("/api/boards", (req, res) => {
  res.json({ slides: state.boards.slides.filter(s => s.enabled).map(B.withUrl), nextMatch: nextMatch(), clubLogo: "/logo.png" });
});
app.get("/media/:id", async (req, res) => {
  const m = await store.getMedia(req.params.id);
  if (!m) return res.status(404).end();
  res.set({ "Content-Type": m.mime, "Cache-Control": "public, max-age=31536000, immutable", "Content-Security-Policy": "default-src 'none'; sandbox", "Content-Disposition": "inline" });
  res.send(m.data);
});

// ---------- админ-панель: вход ----------
function requireAdmin(req, res, next) {
  if (!validToken(cookieOf(req, "fc_admin"))) return res.status(401).json({ error: "unauthorized" });
  next();
}

app.post("/api/admin/login", limiter("login", 8, 10 * 60e3), (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: "admin_disabled" });
  if (!passwordOk(req.body && req.body.password)) return res.status(401).json({ error: "bad_password" });
  const secure = req.secure ? "; Secure" : "";
  res.set("Set-Cookie", `fc_admin=${encodeURIComponent(makeToken())}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secure}`);
  res.json({ ok: true });
});
app.post("/api/admin/logout", (req, res) => {
  res.set("Set-Cookie", "fc_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
  res.json({ ok: true });
});
app.get("/api/admin/me", requireAdmin, (req, res) => res.json({ ok: true, store: store.mode() }));

// ---------- админ-панель: данные ----------
const admin = express.Router();
admin.use(requireAdmin);

admin.get("/meta", (req, res) => res.json({ sectors: L.SECTOR_NAMES.map(n => L.SECTORS[n]), statuses: L.STATUSES, totalSeats: L.SEATS.length, activityKinds: ACT.KINDS, defaultActivities: ACT.defaultActivities() }));

const adminMatch = m => ({ ...m, stats: matchStats(m) });
admin.get("/matches", (req, res) => {
  res.json({ matches: [...state.matches].sort((a, b) => b.startsAt.localeCompare(a.startsAt)).map(adminMatch) });
});

async function persist(res, mutate, rollback) {
  try { await store.save(state); return true; }
  catch (err) { console.error("save failed:", err.message); rollback(); rebuildIndex(); res.status(503).json({ error: "storage_unavailable" }); return false; }
}

admin.post("/matches", async (req, res) => {
  const b = req.body || {};
  let base = L.defaultMatch();
  if (typeof b.copyFrom === "string") {
    const src = findMatch(b.copyFrom);
    if (!src) return res.status(404).json({ error: "not_found" });
    base = { ...JSON.parse(JSON.stringify(src)), id: L.newId("m_"), status: "draft", createdAt: new Date().toISOString() };
    base.title = `${src.title} (копия)`.slice(0, 120);
  }
  const { errors, match } = L.cleanMatch(b, base, { mediaHas });
  if (errors.length) return res.status(400).json({ error: "validation", details: errors });
  match.status = L.STATUSES.includes(b.status) ? b.status : "draft";
  state.matches.push(match);
  if (!await persist(res, null, () => state.matches.pop())) return;
  res.status(201).json(adminMatch(match));
});

admin.put("/matches/:id", async (req, res) => {
  const idx = state.matches.findIndex(m => m.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: "not_found" });
  const old = state.matches[idx];
  const { errors, match } = L.cleanMatch(req.body || {}, old, { mediaHas });
  if (errors.length) return res.status(400).json({ error: "validation", details: errors });
  match.id = old.id; match.createdAt = old.createdAt; match.demoSeed = old.demoSeed;
  state.matches[idx] = match;
  if (!await persist(res, null, () => { state.matches[idx] = old; })) return;
  gcMedia();
  res.json(adminMatch(match));
});

admin.delete("/matches/:id", async (req, res) => {
  const idx = state.matches.findIndex(m => m.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: "not_found" });
  const m = state.matches[idx];
  if (realSold(m.id).size) return res.status(409).json({ error: "has_orders" });
  const removedOrders = state.orders.filter(o => o.matchId === m.id);
  state.matches.splice(idx, 1);
  state.orders = state.orders.filter(o => o.matchId !== m.id);
  if (!await persist(res, null, () => { state.matches.splice(idx, 0, m); state.orders.push(...removedOrders); })) return;
  rebuildIndex();
  gcMedia();
  res.json({ ok: true });
});

const ORDER_STATUS_TEXT = { paid: "оплачен", pending: "ждёт оплату", failed: "оплата не прошла", expired: "бронь истекла", cancelled: "отменён", refund_needed: "нужен возврат" };
const labelOrder = o => {
  const { accessKey, base, ...rest } = o;
  const payment = o.payment && typeof o.payment === "object" ? { ...o.payment, token: undefined } : { provider: "demo", status: "success" };
  return { ...rest, payment, orderUrl: orderUrl(o), statusText: ORDER_STATUS_TEXT[o.status] || o.status,
    seatsText: [...o.seats.map(s => `${s.sector}·${s.row}·${s.seat}`), ...(o.vip || []).map(v => (v.whole ? `${v.box} целиком` : `${v.box}·места ${v.seats.join(",")}`))].join(", "),
    ticketsTotal: (o.tickets || []).length, ticketsUsed: (o.tickets || []).filter(tk => tk.usedAt).length };
};
// список постранично (новые сверху): на распродаже заказов тысячи, CSV выгружает всё
admin.get("/orders", (req, res) => {
  const mid = typeof req.query.matchId === "string" ? req.query.matchId : null;
  const size = Math.min(500, Math.max(1, Number(req.query.size) || 100));
  const all = state.orders.filter(o => !mid || o.matchId === mid).sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const pages = Math.max(1, Math.ceil(all.length / size));
  const page = Math.min(pages, Math.max(1, Number(req.query.page) || 1));
  const titles = Object.fromEntries(state.matches.map(m => [m.id, m.title]));
  const list = all.slice((page - 1) * size, page * size);
  res.json({ orders: list.map(o => ({ ...labelOrder(o), matchTitle: titles[o.matchId] || "" })), total: all.length, page, pages, size });
});

admin.post("/orders/:id/cancel", async (req, res) => {
  const o = state.orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: "not_found" });
  if (!ACTIVE.has(o.status)) return res.status(409).json({ error: "already_cancelled" });
  const prev = o.status;
  o.status = "cancelled"; o.cancelledAt = new Date().toISOString();
  rebuildIndex();
  if (!await persist(res, null, () => { o.status = prev; delete o.cancelledAt; })) return;
  res.json(labelOrder(o));
});
// возврат: деньги возвращаем в кабинете платёжной системы, здесь только отмечаем сумму и причину для учёта
admin.post("/orders/:id/refund", async (req, res) => {
  const o = state.orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: "not_found" });
  if (o.status !== "cancelled" || !o.paidAt) return res.status(409).json({ error: "not_refundable" });
  const b = req.body || {};
  const amount = Number(b.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > o.total) return res.status(400).json({ error: "validation", details: ["Сумма возврата: целое число не больше суммы заказа"] });
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 200) : "";
  const prev = o.refund;
  o.refund = { amount, note, at: new Date().toISOString() };
  if (!await persist(res, null, () => { o.refund = prev; })) return;
  res.json(labelOrder(o));
});
// стереть ФИО, телефон и почту покупателя по его запросу (билеты и учёт остаются)
admin.post("/orders/:id/erase", async (req, res) => {
  const o = state.orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: "not_found" });
  if (o.erasedAt) return res.status(409).json({ error: "already_erased" });
  const prev = { name: o.name, phone: o.phone, email: o.email };
  RET.erase(o);
  if (!await persist(res, null, () => Object.assign(o, prev, { erasedAt: undefined }))) return;
  res.json(labelOrder(o));
});
admin.post("/orders/:id/resend", limiter("resend", 30, 60e3), async (req, res) => {
  const o = state.orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: "not_found" });
  if (o.status !== "paid" || !(o.tickets || []).length) return res.status(409).json({ error: "not_paid" });
  if (!o.accessKey) { o.accessKey = crypto.randomBytes(16).toString("hex"); o.base = o.base || publicBase(req); }
  const delivery = await deliverTickets(o);
  res.json({ delivery, orderUrl: orderUrl(o) });
});
admin.post("/orders/:id/check-payment", async (req, res) => {
  const o = state.orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: "not_found" });
  if (!o.payment || o.payment.provider !== "tarlan") return res.status(409).json({ error: "not_tarlan" });
  try { const s = await PAY.checkStatus(o.id); if (s && s.code) await applyPayment(o, s); res.json({ tarlan: s, order: labelOrder(o) }); }
  catch (err) { res.status(502).json({ error: "tarlan_unavailable", message: String(err.message).slice(0, 200) }); }
});

// ---------- валидаторы и журнал проверок ----------
// тестовое письмо: проверка SMTP и MAIL_FROM до первой продажи; ошибка провайдера показывается как есть
admin.post("/mail-test", limiter("mail-test", 10, 60e3), async (req, res) => {
  const to = typeof (req.body || {}).to === "string" ? req.body.to.trim() : "";
  if (!EMAIL_RE.test(to)) return res.status(400).json({ error: "bad_email" });
  if (!MAIL.enabled()) return res.status(400).json({ error: "validation", details: ["SMTP_URL не задан: письма не уходят"] });
  try {
    await MAIL.sendTest({ to, replyTo: state.visit.supportEmail || undefined });
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: "send_failed", details: [String(err.message).slice(0, 300)] });
  }
});
admin.get("/validators", (req, res) => res.json({ validators: state.validators.map(STAFF.publicValidator), sharedPassword: SHARED_ON }));
admin.post("/validators", async (req, res) => {
  const { errors, name, login } = STAFF.cleanValidator(req.body || {}, state.validators);
  if (errors.length) return res.status(400).json({ error: "validation", details: errors });
  if (state.validators.length >= 100) return res.status(409).json({ error: "too_many" });
  const password = STAFF.newPassword();
  const v = { id: L.newId("v_"), name, login, active: true, createdAt: new Date().toISOString(), ...STAFF.hashPassword(password) };
  state.validators.push(v);
  if (!await persist(res, null, () => state.validators.pop())) return;
  res.status(201).json({ validator: STAFF.publicValidator(v), password });
});
admin.post("/validators/:id/password", async (req, res) => {
  const v = state.validators.find(x => x.id === req.params.id);
  if (!v) return res.status(404).json({ error: "not_found" });
  const old = { salt: v.salt, hash: v.hash }, password = STAFF.newPassword();
  Object.assign(v, STAFF.hashPassword(password));
  if (!await persist(res, null, () => Object.assign(v, old))) return;
  res.json({ validator: STAFF.publicValidator(v), password });
});
admin.patch("/validators/:id", async (req, res) => {
  const v = state.validators.find(x => x.id === req.params.id);
  if (!v) return res.status(404).json({ error: "not_found" });
  const b = req.body || {}, old = { name: v.name, active: v.active };
  if (typeof b.active === "boolean") v.active = b.active;
  if (b.name !== undefined) {
    const name = typeof b.name === "string" ? b.name.trim().slice(0, 60) : "";
    if (name.length < 2) return res.status(400).json({ error: "validation", details: ["Укажите имя валидатора"] });
    v.name = name;
  }
  if (!await persist(res, null, () => Object.assign(v, old))) return;
  res.json({ validator: STAFF.publicValidator(v) });
});
admin.delete("/validators/:id", async (req, res) => {
  const idx = state.validators.findIndex(x => x.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: "not_found" });
  const [v] = state.validators.splice(idx, 1);
  if (!await persist(res, null, () => state.validators.splice(idx, 0, v))) return;
  res.json({ ok: true });
});
admin.get("/scans", (req, res) => {
  const mid = typeof req.query.matchId === "string" ? req.query.matchId : null;
  const list = state.scans.filter(s => !mid || s.matchId === mid);
  const summary = { total: list.length, ok: 0, byResult: {}, byGate: {}, byStaff: {} };
  for (const s of list) {
    summary.byResult[s.result] = (summary.byResult[s.result] || 0) + 1;
    if (s.result !== "ok") continue;
    summary.ok++;
    summary.byGate[s.gate] = (summary.byGate[s.gate] || 0) + 1;
    summary.byStaff[s.staff] = (summary.byStaff[s.staff] || 0) + 1;
  }
  res.json({ summary, scans: list.slice(-300).reverse() });
});

admin.post("/tickets/:code/reset", async (req, res) => {
  const x = ticketOf(req.params.code);
  if (!x) return res.status(404).json({ error: "not_found" });
  const prev = { usedAt: x.t.usedAt, usedBy: x.t.usedBy };
  x.t.usedAt = null; x.t.usedBy = null;
  if (!await persist(res, null, () => Object.assign(x.t, prev))) return;
  res.json(ticketView(x));
});

const csvCell = v => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   // защита от формул в Excel
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
admin.get("/orders.csv", (req, res) => {
  const mid = typeof req.query.matchId === "string" ? req.query.matchId : null;
  const titles = Object.fromEntries(state.matches.map(m => [m.id, m.title]));
  const rows = [["Заказ", "Дата", "Матч", "Статус", "Оплата", "Транзакция", "Карта", "Имя", "Телефон", "Email", "Места", "Сумма"]];
  for (const o of state.orders.filter(x => !mid || x.matchId === mid)) {
    const p = o.payment && typeof o.payment === "object" ? o.payment : { provider: "demo" };
    rows.push([o.id, o.createdAt, titles[o.matchId] || "", ORDER_STATUS_TEXT[o.status] || o.status, p.provider === "tarlan" ? "Tarlan" : p.provider === "test" ? "тест" : "демо",
      p.transactionId || "", p.maskedPan || "", o.name, o.phone, o.email, labelOrder(o).seatsText, o.total]);
  }
  res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="orders.csv"' });
  res.send("\ufeff" + rows.map(r => r.map(csvCell).join(";")).join("\r\n"));
});
admin.get("/visit", (req, res) => res.json({ visit: state.visit, sectors: [...L.SECTOR_NAMES, ...L.VIP_NAMES] }));
admin.put("/visit", async (req, res) => {
  const { errors, visit } = VIS.cleanVisit((req.body || {}).visit, state.visit, [...L.SECTOR_NAMES, ...L.VIP_NAMES]);
  if (errors.length) return res.status(400).json({ error: "validation", details: errors });
  const old = state.visit;
  state.visit = visit;
  if (!await persist(res, null, () => { state.visit = old; })) return;
  res.json({ visit });
});
admin.get("/vip-info", (req, res) => res.json({ boxes: state.vipInfo }));
admin.put("/vip-info", async (req, res) => {
  const { errors, info } = VI.cleanInfo((req.body || {}).boxes, state.vipInfo, mediaHas);
  if (errors.length) return res.status(400).json({ error: "validation", details: errors });
  const old = state.vipInfo;
  state.vipInfo = info;
  if (!await persist(res, null, () => { state.vipInfo = old; })) return;
  gcMedia();
  res.json({ boxes: info });
});
admin.get("/boards", (req, res) => res.json({ slides: state.boards.slides.map(B.withUrl), nextMatch: nextMatch(), clubLogo: "/logo.png" }));
admin.put("/boards", async (req, res) => {
  const { errors, slides } = B.cleanSlides((req.body || {}).slides, mediaHas);
  if (errors.length) return res.status(400).json({ error: "validation", details: errors });
  const old = state.boards;
  state.boards = { slides };
  if (!await persist(res, null, () => { state.boards = old; })) return;
  gcMedia();
  res.json({ slides: slides.map(B.withUrl), nextMatch: nextMatch(), clubLogo: "/logo.png" });
});
admin.post("/media", limiter("upload", 40, 10 * 60e3), express.json({ limit: "3mb" }), async (req, res) => {
  const b64 = req.body && req.body.data;
  if (typeof b64 !== "string" || b64.length < 60 || b64.length > 2.6e6) return res.status(400).json({ error: "bad_image" });
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 64 || buf.length > 1.9e6) return res.status(400).json({ error: "bad_image" });
  const ext = sniffImage(buf);
  if (!ext) return res.status(400).json({ error: "bad_image_type" });
  if (mediaIds.size >= 300) return res.status(409).json({ error: "too_many_images" });
  const id = crypto.randomBytes(8).toString("hex") + "." + ext;
  try { await store.putMedia(id, MIMES[ext], buf); } catch (err) { console.error("media save:", err.message); return res.status(503).json({ error: "storage_unavailable" }); }
  mediaIds.set(id, Date.now());
  res.status(201).json({ id, url: "/media/" + id });
});
app.use("/api/admin", admin);

app.use("/api", (req, res) => res.status(404).json({ error: "not_found" }));

// ---------- статика ----------
app.use(express.static(path.join(__dirname, "public"), {
  extensions: ["html"],
  setHeaders(res, file) {
    res.set("Cache-Control", file.includes(`${path.sep}vendor${path.sep}`) ? "public, max-age=86400" : "no-cache");
  },
}));

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(err.status && err.status < 500 ? err.status : 500).json({ error: err.status && err.status < 500 ? "bad_request" : "server_error" });
});

async function main() {
  const loaded = await store.load();
  if (loaded && Array.isArray(loaded.matches) && Array.isArray(loaded.orders)) state = loaded;
  else {
    state = { matches: [L.defaultMatch({ title: "Футзал · Название матча", status: "on_sale", demoFill: 0.3 })], orders: [], boards: B.defaultBoards(), vipInfo: VI.defaultInfo() };
    await store.save(state);
    console.log("создан демо-матч");
  }
  if (!state.boards || !Array.isArray(state.boards.slides)) { state.boards = B.defaultBoards(); await store.save(state); }
  if (!TICKET_SECRET) {
    if (!state.ticketSecret) { state.ticketSecret = crypto.randomBytes(32).toString("hex"); await store.save(state); }
    TICKET_SECRET = state.ticketSecret;
  }
  if (state.orders.some(o => !o.tickets)) {
    for (const o of state.orders) if (!o.tickets) o.tickets = T.issueTickets(o, TICKET_SECRET);
    await store.save(state);
  }
  if (!state.visit) { state.visit = VIS.defaultVisit(); await store.save(state); }
  if (JSON.stringify(state.visit.entrances) === VIS.OLD_DEFAULT_ENTRANCES || state.visit.activities.length) {
    if (JSON.stringify(state.visit.entrances) === VIS.OLD_DEFAULT_ENTRANCES) state.visit.entrances = VIS.defaultVisit().entrances;
    state.visit.activities = [];
    await store.save(state);
  }
  if (!state.vipInfo) { state.vipInfo = VI.defaultInfo(); await store.save(state); }
  let migrated = false;
  if (!Array.isArray(state.validators)) { state.validators = []; migrated = true; }
  if (!Array.isArray(state.scans)) { state.scans = []; migrated = true; }
  for (const [k, v] of Object.entries(VIS.DEFAULT_CONTACTS)) if (state.visit[k] === undefined) { state.visit[k] = v; migrated = true; }
  for (const o of state.orders) {
    if (!o.payment || typeof o.payment !== "object") { o.payment = { provider: "demo", status: "success" }; migrated = true; }
    if (!o.accessKey) { o.accessKey = crypto.randomBytes(16).toString("hex"); migrated = true; }
  }
  for (const m of state.matches) {
    if (!m.queue) { m.queue = { enabled: false, perMinute: 60 }; migrated = true; }
    if (m.awayLogo === undefined) m.awayLogo = null;
    if (m.cubeImage === undefined) m.cubeImage = null;
    if (m.cubeInfo === undefined) m.cubeInfo = true;
    if (!m.vip) m.vip = L.defaultVip();
    if (!Array.isArray(m.activities)) { m.activities = ACT.defaultActivities(); migrated = true; }
  }
  if (migrated) await store.save(state);
  for (const m of await store.listMedia()) mediaIds.set(m.id, m.createdAt);
  rebuildIndex();
  let sweeping = false;
  setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    sweepPending().then(() => retryDeliveries()).catch(err => console.error("sweep:", err.message)).finally(() => { sweeping = false; });
  }, Number(process.env.SWEEP_MS) || 20e3).unref();
  // очередь ожидания: раз в секунду пускаем следующих
  setInterval(() => QUEUE.tick(state.matches, Date.now()), 1000).unref();
  // персональные данные: раз в час стираем ФИО, телефон и почту после RETENTION_DAYS дней после матча
  const RETENTION_DAYS = Number(process.env.RETENTION_DAYS) || 180;
  const eraseOld = () => {
    const n = RET.sweep(state.orders, findMatch, RETENTION_DAYS, Date.now());
    if (n) { rebuildIndex(); store.save(state).catch(err => console.error("erase:", err.message)); console.log(`стёрты персональные данные: заказов ${n}`); }
  };
  eraseOld();
  setInterval(eraseOld, 3600e3).unref();
  app.listen(PORT, () => console.log(`FC Semey Tickets: http://localhost:${PORT} (хранилище: ${store.mode()}, оплата: ${PAY.mode()})`));
}
main().catch(err => { console.error(err); process.exit(1); });
