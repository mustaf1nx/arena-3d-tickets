const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const POW = require("../public/pow.js");
const L = require("../lib/logic");

const PORT = 4100 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = path.join(os.tmpdir(), `fc-sec-${process.pid}.json`);
const MEDIA = path.join(os.tmpdir(), `fc-sec-media-${process.pid}`);
const ADMIN_PW = "sec-admin-pw";
let proc, adminCookie = "", matchId;

async function call(method, url, body, opts = {}) {
  const headers = { ...(body ? { "Content-Type": "application/json" } : {}), ...(opts.cookie !== false && adminCookie ? { Cookie: adminCookie } : {}), ...(opts.headers || {}) };
  const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* html */ }
  return { status: r.status, json, text, headers: r.headers };
}
const waitUp = async base => { for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "/healthz")).ok) return; } catch (_) { /* ждём */ } await new Promise(r => setTimeout(r, 100)); } throw new Error("сервер не поднялся"); };

let buyerSeq = 0;
const freshBuyer = () => { const n = ++buyerSeq; return { name: "Тест Покупатель", phone: `+7 708 ${String(200 + n).padStart(3, "0")} ${String(n % 100).padStart(2, "0")} ${String((n * 3) % 100).padStart(2, "0")}`, email: `s${n}.${process.pid}@example.com`, consent: true }; };
async function solved(base = BASE) {
  const r = await fetch(base + "/api/challenge");
  const j = await r.json();
  return { id: j.id, nonce: POW.solve(j.prefix, j.bits) };
}
const order = async (seats, extra = {}, sessionCookie) => call("POST", `/api/matches/${matchId}/orders`, { seats, ...freshBuyer(), pow: await solved(), ...extra }, { cookie: false, headers: sessionCookie ? { Cookie: sessionCookie } : {} });
const payPath = r => new URL(r.json.payUrl).pathname.replace("/pay/test/", "/api/pay/test/");
const orderPath = r => new URL(r.json.orderUrl).pathname.replace("/order/", "/api/orders/");
async function buy(seats, extra = {}) {
  const r = await order(seats, extra);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const paid = await call("POST", payPath(r), { result: "success" }, { cookie: false });
  assert.equal(paid.json.status, "paid");
  const view = await call("GET", orderPath(r), null, { cookie: false });
  return { orderId: r.json.orderId, total: r.json.total, view: view.json, tickets: view.json.tickets };
}
async function freshSeats(n, from = 0) {
  const st = (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json;
  const sold = new Set(st.sold), closed = new Set(st.closedSectors), out = [];
  for (const s of L.SEATS) if (!s.flag && !sold.has(s.i) && !closed.has(s.sector) && out.length < n + from) out.push(s.i);
  return out.slice(from);
}

test.before(async () => {
  fs.rmSync(DATA, { force: true });
  proc = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(PORT), DATA_FILE: DATA, MEDIA_DIR: MEDIA, ORDER_RATE_LIMIT: "1000", ADMIN_PASSWORD: ADMIN_PW, STAFF_PASSWORD: "sec-staff-pw", SESSION_SECRET: "sec-secret", DATABASE_URL: "", SMTP_URL: "", ALLOW_TEST_PAYMENTS: "1", RAILWAY_ENVIRONMENT: "", NODE_ENV: "", PAYMENT_HOLD_SEC: "900" },
    stdio: "ignore",
  });
  await waitUp(BASE);
  const lg = await call("POST", "/api/admin/login", { password: ADMIN_PW }, { cookie: false });
  adminCookie = lg.headers.get("set-cookie").split(";")[0];
  matchId = (await call("GET", "/api/matches", null, { cookie: false })).json.matches[0].id;
});
test.after(() => { if (proc) proc.kill(); fs.rmSync(DATA, { force: true }); fs.rmSync(MEDIA, { recursive: true, force: true }); });

test("защита: без вызова заказ не принимается, вызов одноразовый, скрытое поле ловит ботов", async () => {
  const [s] = await freshSeats(1);
  const body = { seats: [s], ...freshBuyer() };
  assert.equal((await call("POST", `/api/matches/${matchId}/orders`, body, { cookie: false })).status, 403);
  const ch = await fetch(BASE + "/api/challenge");
  assert.match(ch.headers.get("set-cookie"), /fc_sess=[a-f0-9]{32}; HttpOnly; SameSite=Lax/);
  const c = await ch.json();
  const pow = { id: c.id, nonce: POW.solve(c.prefix, c.bits) };
  assert.equal((await call("POST", `/api/matches/${matchId}/orders`, { ...body, website: "http://spam.example", pow }, { cookie: false })).json.error, "bad_request");
  const ok = await call("POST", `/api/matches/${matchId}/orders`, { ...body, pow }, { cookie: false });
  assert.equal(ok.status, 201, "вызов не сгорел на ловушке");
  const again = await call("POST", `/api/matches/${matchId}/orders`, { ...body, pow }, { cookie: false });
  assert.equal(again.status, 403, "тот же вызов второй раз не принимается");
});

test("защита: на один телефон не больше двух активных броней и не больше 12 мест в матче", async () => {
  const phone = "+7 705 555 44 33";
  const seats = await freshSeats(30);
  const r1 = await order([seats[0]], { phone, email: "hold1@example.com" });
  const r2 = await order([seats[1]], { phone, email: "hold2@example.com" });
  assert.equal(r1.status, 201); assert.equal(r2.status, 201);
  const r3 = await order([seats[2]], { phone, email: "hold3@example.com" });
  assert.equal(r3.json.error, "too_many_holds");
  await call("POST", payPath(r1), { result: "success" }, { cookie: false });
  await call("POST", payPath(r2), { result: "success" }, { cookie: false });
  const ten = await buy(seats.slice(3, 13), { phone, email: "hold4@example.com" });
  assert.equal(ten.view.status, "paid");
  const over = await order([seats[13]], { phone, email: "hold5@example.com" });
  assert.equal(over.status, 429);
  assert.equal(over.json.error, "buyer_limit", "уже 12 мест у этого покупателя");
});

test("защита: с одной сессии не больше трёх неоплаченных броней, потом отказ", async () => {
  const sess = "fc_sess=" + "ab".repeat(16);
  const seats = await freshSeats(40, 20);
  const res = [];
  for (let i = 0; i < 4; i++) res.push(await order([seats[i]], {}, sess));
  assert.deepEqual(res.slice(0, 3).map(r => r.status), [201, 201, 201]);
  assert.equal(res[3].status, 429);
  assert.equal(res[3].json.error, "too_many_holds", "четвёртая бронь с той же сессии не принимается");
});

test("бронь: покупатель снимает неоплаченную бронь сам, место свободно, оплатить уже нельзя", async () => {
  await call("PUT", `/api/admin/matches/${matchId}`, { queue: { enabled: false, perMinute: 60 } });
  const [s] = await freshSeats(1);
  const r = await order([s]);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const path = orderPath(r);
  const wrong = await call("POST", path.replace(/[^/]+$/, "x".repeat(32)) + "/cancel", null, { cookie: false });
  assert.equal(wrong.status, 404, "чужой ключ не снимает бронь");
  const c = await call("POST", `${path}/cancel`, null, { cookie: false });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.equal(c.json.status, "expired");
  assert.equal(c.json.cancelledByBuyer, true);
  const st = (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json;
  assert.ok(!st.sold.includes(s), "место снова в продаже");
  assert.equal((await call("POST", `${path}/cancel`, null, { cookie: false })).status, 409, "второй раз уже нельзя");
  const paid = await call("POST", payPath(r), { result: "success" }, { cookie: false });
  assert.equal(paid.json.declined, "cancelled_by_buyer", "после отмены оплата не проходит");
  assert.equal((await call("GET", path, null, { cookie: false })).json.status, "expired");
});

test("почта: тестовое письмо без SMTP_URL не уходит и говорит почему", async () => {
  const bad = await call("POST", "/api/admin/mail-test", { to: "не-адрес" });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, "bad_email");
  const off = await call("POST", "/api/admin/mail-test", { to: "check@example.com" });
  assert.equal(off.status, 400);
  assert.match(off.json.details[0], /SMTP_URL/);
});

test("очередь: без допуска заказ не принимается, позиции в очереди правильные, потом пускают", async () => {
  const put = await call("PUT", `/api/admin/matches/${matchId}`, { queue: { enabled: true, perMinute: 1 } });
  assert.equal(put.status, 200);
  const st = (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json;
  assert.equal(st.match.queue.enabled, true);
  const sessions = [];
  for (let i = 0; i < 3; i++) {
    const q = await call("GET", `/api/matches/${matchId}/queue`, null, { cookie: false });
    sessions.push(q.headers.get("set-cookie").split(";")[0]);
  }
  const pos = [];
  for (const c of sessions) pos.push((await call("GET", `/api/matches/${matchId}/queue`, null, { cookie: false, headers: { Cookie: c } })).json.position);
  assert.deepEqual(pos, [1, 2, 3]);
  const [s] = await freshSeats(1, 40);
  const blocked = await order([s]);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error, "queue_required");
  await call("PUT", `/api/admin/matches/${matchId}`, { queue: { enabled: true, perMinute: 600 } });
  const first = sessions[0];
  let admitted = false;
  for (let i = 0; i < 30 && !admitted; i++) {
    const q = await call("GET", `/api/matches/${matchId}/queue`, null, { cookie: false, headers: { Cookie: first } });
    admitted = q.json.admitted === true;
    if (!admitted) await new Promise(r => setTimeout(r, 200));
  }
  assert.equal(admitted, true, "первого пустили");
  const ok = await order([s], {}, first);
  assert.equal(ok.status, 201, "пущенный покупатель оформляет заказ");
  await call("PUT", `/api/admin/matches/${matchId}`, { queue: { enabled: false, perMinute: 60 } });
  assert.equal((await call("GET", `/api/matches/${matchId}/queue`, null, { cookie: false })).json.enabled, false);
});

test("очередь: неверные настройки отклоняются", async () => {
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { queue: { enabled: true, perMinute: 0 } })).status, 400);
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { queue: { enabled: true, perMinute: 9999 } })).status, 400);
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { queue: "да" })).status, 400);
});

test("офлайн: список без ФИО и телефона, проход без связи уходит пакетом, повтор и дубль не записываются дважды", async () => {
  const v = await call("POST", "/api/admin/validators", { name: "Офлайн Тест", login: "off" + process.pid });
  assert.equal(v.status, 201);
  const lg = await call("POST", "/api/staff/login", { login: v.json.validator.login, password: v.json.password }, { cookie: false });
  const sc = lg.headers.get("set-cookie").split(";")[0];
  const staff = (extra = {}) => ({ cookie: false, headers: { Cookie: sc }, ...extra });
  const b = await buy(await freshSeats(2), { name: "Ермек Тестов", email: "ofl@example.com", phone: "+7 709 111 22 33" });
  const pack = await call("GET", `/api/staff/packs/${matchId}`, null, staff());
  assert.equal(pack.status, 200);
  const mine = pack.json.tickets.find(t => t.c === b.tickets[0].code);
  assert.ok(mine, "билет в списке");
  assert.equal(mine.s, "valid");
  const raw = JSON.stringify(pack.json);
  assert.ok(!raw.includes("Ермек") && !raw.includes("@example") && !raw.includes("709 111"), "персональных данных в списке нет");
  const at = new Date(Date.now() - 120e3).toISOString();
  const batch = [
    { id: "off-test-0001", code: b.tickets[0].code, at, gate: "Вход 2" },
    { id: "off-test-0002", code: b.tickets[1].code, at, gate: "Вход 2" },
    { id: "off-test-0003", code: "ZZZZZZZZZZZZZZZZ", at, gate: "Вход 2" },
    { id: "off-test-0001", code: b.tickets[0].code, at, gate: "Вход 2" },
  ];
  const r = await call("POST", "/api/staff/sync", { matchId, scans: batch }, staff());
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.results.map(x => x.result), ["ok", "ok", "invalid", "duplicate"]);
  const again = await call("POST", "/api/staff/sync", { matchId, scans: batch.slice(0, 2) }, staff());
  assert.deepEqual(again.json.results.map(x => x.result), ["ok", "ok"], "повторная отправка принята без второй записи");
  assert.ok(again.json.results.every(x => x.again === true));
  const conflict = await call("POST", "/api/staff/sync", { matchId, scans: [{ id: "off-test-0009", code: b.tickets[0].code, at: new Date().toISOString(), gate: "Вход 1" }] }, staff());
  assert.equal(conflict.json.results[0].result, "used", "второй телефон увидит, что билет уже прошёл");
  assert.equal(conflict.json.results[0].usedBy, "Вход 2", "и где именно");
  const bad = await call("POST", "/api/staff/sync", { matchId, scans: [{ code: "X" }] }, staff());
  assert.equal(bad.json.results[0].result, "bad");
  assert.equal((await call("POST", "/api/staff/sync", { matchId, scans: [] }, { cookie: false })).status, 401, "без входа не принимаем");
  const pack2 = await call("GET", `/api/staff/packs/${matchId}`, null, staff());
  assert.equal(pack2.json.tickets.find(t => t.c === b.tickets[0].code).s, "used");
  const log = (await call("GET", `/api/admin/scans?matchId=${matchId}`)).json;
  assert.ok(log.scans.some(s => s.offline && s.code === b.tickets[0].code && s.result === "ok"), "офлайн-проход виден в журнале");
});

test("возврат и стирание: возврат только для отменённого оплаченного заказа, сумма не больше, стирание убирает ФИО и телефон", async () => {
  const b = await buy(await freshSeats(1), { name: "Стирать Тест", phone: "+7 707 777 88 99", email: "erase@example.com" });
  assert.equal((await call("POST", `/api/admin/orders/${b.orderId}/refund`, { amount: 100 })).json.error, "not_refundable");
  await call("POST", `/api/admin/orders/${b.orderId}/cancel`, {});
  assert.equal((await call("POST", `/api/admin/orders/${b.orderId}/refund`, { amount: b.total + 1 })).status, 400);
  const rf = await call("POST", `/api/admin/orders/${b.orderId}/refund`, { amount: b.total, note: "отмена по просьбе" });
  assert.equal(rf.status, 200);
  assert.equal(rf.json.refund.amount, b.total);
  const er = await call("POST", `/api/admin/orders/${b.orderId}/erase`, {});
  assert.equal(er.status, 200);
  assert.equal(er.json.name, "Удалено");
  const list = (await call("GET", `/api/admin/orders?matchId=${matchId}`)).json.orders.find(o => o.id === b.orderId);
  assert.equal(list.phone, ""); assert.equal(list.email, "");
  assert.equal((await call("POST", `/api/admin/orders/${b.orderId}/erase`, {})).status, 409);
});

test("вход сотрудников: логин блокируется после 8 ошибок, даже с правильным паролем", async () => {
  const v = await call("POST", "/api/admin/validators", { name: "Блокировка", login: "lock" + process.pid });
  const login = v.json.validator.login, right = v.json.password;
  const codes = [];
  for (let i = 0; i < 8; i++) codes.push((await call("POST", "/api/staff/login", { login, password: "wrong" + i }, { cookie: false })).status);
  assert.deepEqual([...new Set(codes)], [401]);
  const locked = await call("POST", "/api/staff/login", { login, password: right }, { cookie: false });
  assert.equal(locked.status, 429);
  assert.equal(locked.json.error, "locked");
});

test("общий пароль сканера выключен по умолчанию", async () => {
  const r = await call("POST", "/api/staff/login", { password: "sec-staff-pw" }, { cookie: false });
  assert.equal(r.status, 401);
});

test("страницы оферты и возврата открываются", async () => {
  assert.equal((await call("GET", "/offer", null, { cookie: false })).status, 200);
  const refund = await call("GET", "/refund", null, { cookie: false });
  assert.equal(refund.status, 200);
  assert.match(refund.text, /Возврат билетов/);
});

test("боевой сервер без ключей Tarlan: продажи закрыты, тестовая оплата и общий вход выключены", async () => {
  const port = PORT + 400, base = `http://127.0.0.1:${port}`, data = DATA + ".prod.json";
  fs.rmSync(data, { force: true });
  const p = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(port), DATA_FILE: data, MEDIA_DIR: MEDIA + "-prod", ADMIN_PASSWORD: "x-admin", STAFF_PASSWORD: "x-staff", SESSION_SECRET: "s", DATABASE_URL: "", SMTP_URL: "", RAILWAY_ENVIRONMENT: "production", ALLOW_TEST_PAYMENTS: "", STAFF_SHARED_ENABLED: "" },
    stdio: "ignore",
  });
  try {
    await waitUp(base);
    const list = await (await fetch(base + "/api/matches")).json();
    assert.equal(list.paymentReady, false, "оплата не настроена");
    assert.equal(list.matches[0].salesOpen, false, "продажа закрыта");
    const mid = list.matches[0].id;
    const r = await fetch(`${base}/api/matches/${mid}/orders`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seats: [1], ...freshBuyer() }) });
    assert.equal(r.status, 503);
    assert.equal((await r.json()).error, "payment_unavailable");
    const shared = await fetch(base + "/api/staff/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "x-staff" }) });
    assert.equal(shared.status, 401, "общий пароль сканера выключен");
  } finally {
    p.kill();
    fs.rmSync(data, { force: true });
  }
});
