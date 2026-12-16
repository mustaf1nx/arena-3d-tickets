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

let state = { matches: [], orders: [], boards: B.defaultBoards(), vipInfo: VI.defaultInfo(), visit: VIS.defaultVisit() };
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
    if (o.status === "cancelled") continue;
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
  awayLogo: mediaUrl(m.awayLogo), cubeImage: mediaUrl(m.cubeImage), cubeInfo: m.cubeInfo !== false });

function soldUnion(m) {
  const set = new Set(realSold(m.id));
  for (const i of L.demoSoldSet(m)) set.add(i);
  return set;
}

function matchStats(m) {
  const closed = new Set(m.closedSectors);
  let capacity = 0;
  for (const s of L.SEATS) if (!s.flag && !closed.has(s.sector)) capacity++;
  let orders = 0, revenue = 0;
  for (const o of state.orders) {
    if (o.matchId !== m.id || o.status === "cancelled") continue;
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
  return { capacity, soldReal: realSold(m.id).size + vipSoldCount, soldDemo: L.demoSoldSet(m).size, orders, revenue, bySector };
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
function limiter(name, max, windowMs) {
  return (req, res, next) => {
    const key = name + "|" + req.ip, now = Date.now();
    const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (arr.length >= max) return res.status(429).json({ error: "too_many_requests" });
    arr.push(now); hits.set(key, arr);
    next();
  };
}
setInterval(() => { const now = Date.now(); for (const [k, arr] of hits) { if (!arr.some(t => now - t < 3600e3)) hits.delete(k); } }, 600e3).unref();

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
  res.json({ matches: list });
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

const PHONE_RE = /^\+?\d[\d\s()-]{9,19}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

app.post("/api/matches/:id/orders", limiter("order", Number(process.env.ORDER_RATE_LIMIT) || 20, 60e3), async (req, res) => {
  const m = findMatch(req.params.id);
  if (!m || m.status === "draft") return res.status(404).json({ error: "not_found" });
  if (m.status !== "on_sale") return res.status(409).json({ error: "sales_closed" });

  const b = req.body || {};
  const name = typeof b.name === "string" ? b.name.trim() : "";
  const phone = typeof b.phone === "string" ? b.phone.trim() : "";
  const email = typeof b.email === "string" ? b.email.trim() : "";
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: "bad_name" });
  if (!PHONE_RE.test(phone)) return res.status(400).json({ error: "bad_phone" });
  if (email && (email.length > 120 || !EMAIL_RE.test(email))) return res.status(400).json({ error: "bad_email" });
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
  const order = {
    id: "FC-" + crypto.randomBytes(4).toString("hex").toUpperCase(),
    matchId: m.id, seats, vip: vipItems, total,
    name, phone, email, status: "paid", payment: "demo", createdAt: new Date().toISOString(),
  };
  order.tickets = T.issueTickets(order, TICKET_SECRET);
  state.orders.push(order);
  order.tickets.forEach(tk => ticketIndex.set(tk.code, order));
  let set = soldByMatch.get(m.id);
  if (!set) soldByMatch.set(m.id, set = new Set());
  ids.forEach(i => set.add(i));
  vipItems.forEach(v => addVipSold(m.id, v.box, v.seats));
  try {
    await store.save(state);
  } catch (err) {
    state.orders.pop(); rebuildIndex();
    console.error("order save failed:", err.message);
    return res.status(503).json({ error: "storage_unavailable" });
  }
  const base = publicBase(req);
  res.status(201).json({ orderId: order.id, total: order.total, seats, vip: vipItems, emailTo: email || null,
    tickets: order.tickets.map(tk => ({ code: tk.code, label: tk.label, url: `${base}/t/${tk.code}` })) });
  if (email) deliverTickets(order, m, base);
});

// ---------- рекламные борты и картинки ----------
// ---------- билеты: выдача, ссылки, вход ----------
async function deliverTickets(order, m, base) {
  let status = "failed";
  try {
    status = await MAIL.sendTickets({ to: order.email, orderId: order.id, name: order.name, match: m, tickets: order.tickets, base, pretty: T.pretty });
  } catch (err) { console.error("письмо с билетами не отправлено:", err.message); }
  order.delivery = { email: status, at: new Date().toISOString() };
  try { await store.save(state); } catch (err) { console.error("save delivery:", err.message); }
}
function ticketOf(code) {
  const c = T.verify(code, TICKET_SECRET);
  const o = c ? ticketIndex.get(c) : null;
  const tk = o ? o.tickets.find(x => x.code === c) : null;
  return tk ? { o, t: tk, m: findMatch(o.matchId) || null } : null;
}
const ticketStatus = (o, tk) => (o.status === "cancelled" ? "cancelled" : tk.usedAt ? "used" : "valid");
function ticketView({ o, t: tk, m }) {
  return {
    code: tk.code, label: tk.label, status: ticketStatus(o, tk),
    route: VIS.routeFor(state.visit, tk.label, sec => (L.SECTORS[sec] ? L.SECTORS[sec].tier : "upper")), usedAt: tk.usedAt, usedBy: tk.usedBy, orderId: o.id, holder: o.name,
    match: m ? { id: m.id, title: m.title, home: m.home, away: m.away, venue: m.venue, startsAt: m.startsAt } : null,
  };
}
app.get("/t/:code", (req, res) => res.sendFile(path.join(__dirname, "public", "ticket.html")));
app.get("/api/tickets/:code", limiter("ticket", 120, 60e3), (req, res) => {
  const x = ticketOf(req.params.code);
  if (!x) return res.status(404).json({ error: "not_found" });
  res.json(ticketView(x));
});
app.get("/api/tickets/:code/qr.png", async (req, res) => {
  const x = ticketOf(req.params.code);
  if (!x) return res.status(404).end();
  const png = await QRCode.toBuffer(`${publicBase(req)}/t/${x.t.code}`, { type: "png", margin: 1, width: 320 });
  res.set("Content-Type", "image/png");
  res.send(png);
});

function requireStaff(req, res, next) {
  if (!validToken(cookieOf(req, "fc_staff")) && !validToken(cookieOf(req, "fc_admin"))) return res.status(401).json({ error: "unauthorized" });
  next();
}
app.post("/api/staff/login", limiter("staff-login", 8, 10 * 60e3), (req, res) => {
  if (!STAFF_PASSWORD) return res.status(503).json({ error: "staff_disabled" });
  if (!sameSecret(req.body && req.body.password, STAFF_PASSWORD)) return res.status(401).json({ error: "bad_password" });
  const secure = req.secure ? "; Secure" : "";
  res.set("Set-Cookie", `fc_staff=${encodeURIComponent(makeToken())}; HttpOnly; SameSite=Strict; Path=/api/staff; Max-Age=43200${secure}`);
  res.json({ ok: true });
});
app.get("/api/staff/me", requireStaff, (req, res) => {
  const matches = state.matches.filter(m => m.status !== "draft").sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map(m => ({ id: m.id, title: m.title, startsAt: m.startsAt, venue: m.venue, status: m.status }));
  res.json({ ok: true, matches });
});
app.post("/api/staff/checkin", requireStaff, limiter("checkin", 600, 60e3), async (req, res) => {
  const b = req.body || {};
  const match = findMatch(typeof b.matchId === "string" ? b.matchId : "");
  if (!match || match.status === "draft") return res.status(400).json({ error: "bad_match" });
  const gate = typeof b.gate === "string" ? b.gate.trim().slice(0, 30) : "";
  const x = ticketOf(b.code);
  if (!x) return res.json({ result: "invalid" });
  if (x.o.status === "cancelled") return res.json({ result: "cancelled", ticket: ticketView(x) });
  if (x.t.matchId !== match.id) return res.json({ result: "wrong_match", ticket: ticketView(x) });
  if (x.t.usedAt) return res.json({ result: "used", ticket: ticketView(x) });
  x.t.usedAt = new Date().toISOString(); x.t.usedBy = gate || "вход";
  if (!await persist(res, null, () => { x.t.usedAt = null; x.t.usedBy = null; })) return;
  res.json({ result: "ok", ticket: ticketView(x) });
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

const labelOrder = o => ({ ...o, seatsText: [...o.seats.map(s => `${s.sector}·${s.row}·${s.seat}`),
  ...(o.vip || []).map(v => (v.whole ? `${v.box} целиком` : `${v.box}·места ${v.seats.join(",")}`))].join(", "), ticketsTotal: (o.tickets || []).length, ticketsUsed: (o.tickets || []).filter(tk => tk.usedAt).length });
admin.get("/orders", (req, res) => {
  const mid = typeof req.query.matchId === "string" ? req.query.matchId : null;
  const list = state.orders.filter(o => !mid || o.matchId === mid).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 500);
  const titles = Object.fromEntries(state.matches.map(m => [m.id, m.title]));
  res.json({ orders: list.map(o => ({ ...labelOrder(o), matchTitle: titles[o.matchId] || "" })) });
});

admin.post("/orders/:id/cancel", async (req, res) => {
  const o = state.orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: "not_found" });
  if (o.status === "cancelled") return res.status(409).json({ error: "already_cancelled" });
  o.status = "cancelled"; o.cancelledAt = new Date().toISOString();
  rebuildIndex();
  if (!await persist(res, null, () => { o.status = "paid"; delete o.cancelledAt; })) return;
  res.json(labelOrder(o));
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
  const rows = [["Заказ", "Дата", "Матч", "Статус", "Имя", "Телефон", "Email", "Места", "Сумма"]];
  for (const o of state.orders.filter(x => !mid || x.matchId === mid)) {
    rows.push([o.id, o.createdAt, titles[o.matchId] || "", o.status === "cancelled" ? "отменён" : "оплачен (демо)", o.name, o.phone, o.email, labelOrder(o).seatsText, o.total]);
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
  for (const m of state.matches) {
    if (m.awayLogo === undefined) m.awayLogo = null;
    if (m.cubeImage === undefined) m.cubeImage = null;
    if (m.cubeInfo === undefined) m.cubeInfo = true;
    if (!m.vip) m.vip = L.defaultVip();
    if (!Array.isArray(m.activities)) { m.activities = ACT.defaultActivities(); migrated = true; }
  }
  if (migrated) await store.save(state);
  for (const m of await store.listMedia()) mediaIds.set(m.id, m.createdAt);
  rebuildIndex();
  app.listen(PORT, () => console.log(`FC Semey Tickets: http://localhost:${PORT} (хранилище: ${store.mode()})`));
}
main().catch(err => { console.error(err); process.exit(1); });
