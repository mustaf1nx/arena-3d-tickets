const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = path.join(os.tmpdir(), `fc-test-${process.pid}.json`);
const MEDIA = path.join(os.tmpdir(), `fc-media-${process.pid}`);
let proc, cookie = "";

async function call(method, url, body, opts = {}) {
  const headers = { ...(body ? { "Content-Type": "application/json" } : {}), ...(opts.cookie !== false && cookie ? { Cookie: cookie } : {}), ...(opts.headers || {}) };
  const r = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json = null;
  const text = await r.text();
  try { json = JSON.parse(text); } catch (_) { /* csv/html */ }
  return { status: r.status, json, text, headers: r.headers };
}

test.before(async () => {
  fs.rmSync(DATA, { force: true });
  proc = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(PORT), DATA_FILE: DATA, MEDIA_DIR: MEDIA, ORDER_RATE_LIMIT: "1000", ADMIN_PASSWORD: "pw-for-tests", STAFF_PASSWORD: "staff-pw-tests", STAFF_SHARED_ENABLED: "1", ALLOW_TEST_PAYMENTS: "1", SESSION_SECRET: "test-secret", DATABASE_URL: "", SMTP_URL: "" },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + "/healthz")).ok) return; } catch (_) { /* ждём */ }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error("сервер не запустился");
});
test.after(() => { proc.kill(); fs.rmSync(DATA, { force: true }); fs.rmSync(MEDIA, { recursive: true, force: true }); });

let matchId, freeSeat;
const POW = require("../public/pow.js");
const BUYER = { name: "Иван Петров", phone: "+7 777 123 45 67", email: "buyer@example.com", consent: true };
// у каждого заказа свой телефон и почта: лимит броней на покупателя не мешает тестам
let buyerSeq = 0;
const freshBuyer = () => { const n = ++buyerSeq; return { ...BUYER, phone: `+7 706 ${String(100 + n).padStart(3, "0")} ${String(n % 100).padStart(2, "0")} ${String((n * 7) % 100).padStart(2, "0")}`, email: `b${n}.${process.pid}@example.com` }; };
// вызов перед заказом: решаем задачу так же, как браузер
async function solved() {
  const r = await call("GET", "/api/challenge", null, { cookie: false });
  return { id: r.json.id, nonce: POW.solve(r.json.prefix, r.json.bits) };
}
const order = async (seats, extra = {}) => call("POST", `/api/matches/${matchId}/orders`, { seats, ...freshBuyer(), pow: await solved(), ...extra }, { cookie: false });
// ссылки из ответа: /pay/test/ID/TOKEN и /order/ID/KEY
const payPath = r => new URL(r.json.payUrl).pathname.replace("/pay/test/", "/api/pay/test/");
const orderPath = r => new URL(r.json.orderUrl).pathname.replace("/order/", "/api/orders/");
// покупка целиком: заказ → тестовая оплата → заказ с билетами
async function buy(seats, extra = {}, vip) {
  const r = vip ? await call("POST", `/api/matches/${matchId}/orders`, { seats, vip, ...freshBuyer(), pow: await solved(), ...extra }, { cookie: false }) : await order(seats, extra);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const paid = await call("POST", payPath(r), { result: "success" }, { cookie: false });
  assert.equal(paid.json.status, "paid");
  const view = await call("GET", orderPath(r), null, { cookie: false });
  return { orderId: r.json.orderId, total: r.json.total, created: r, view: view.json, tickets: view.json.tickets };
}

test("публичный список и состояние матча", async () => {
  const list = await call("GET", "/api/matches", null, { cookie: false });
  assert.equal(list.status, 200);
  assert.equal(list.json.matches.length, 1);
  matchId = list.json.matches[0].id;
  const st = await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false });
  assert.equal(st.status, 200);
  assert.ok(st.json.tiers.length >= 1);
  const sold = new Set(st.json.sold);
  assert.ok(sold.size > 1000, "демо-заполнение даёт проданные места");
  // первое свободное место обычного сектора
  const seats = require("../lib/logic").SEATS;
  freeSeat = seats.find(s => !s.flag && !sold.has(s.i) && !st.json.closedSectors.includes(s.sector)).i;
});

test("админ-API закрыто без входа", async () => {
  for (const [m, u] of [["GET", "/api/admin/matches"], ["GET", "/api/admin/orders"], ["POST", "/api/admin/matches"], ["GET", "/api/admin/orders.csv"]]) {
    const r = await call(m, u, m === "POST" ? {} : null, { cookie: false });
    assert.equal(r.status, 401, `${m} ${u}`);
  }
});

test("вход: неверный пароль отклоняется, верный выдаёт защищённую cookie", async () => {
  const bad = await call("POST", "/api/admin/login", { password: "wrong" }, { cookie: false });
  assert.equal(bad.status, 401);
  const ok = await call("POST", "/api/admin/login", { password: "pw-for-tests" }, { cookie: false });
  assert.equal(ok.status, 200);
  const set = ok.headers.get("set-cookie");
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Strict/);
  cookie = set.split(";")[0];
  assert.equal((await call("GET", "/api/admin/me")).status, 200);
});

test("подделанная cookie не проходит", async () => {
  const r = await call("GET", "/api/admin/me", null, { cookie: false, headers: { Cookie: "fc_admin=9999999999999.deadbeef" } });
  assert.equal(r.status, 401);
});

test("чужой Origin блокируется у изменяющих запросов", async () => {
  const r = await call("POST", "/api/admin/matches", {}, { headers: { Origin: "https://evil.example" } });
  assert.equal(r.status, 403);
});

test("заказ: валидация, покупка, повторная покупка того же места", async () => {
  assert.equal((await order([freeSeat], { name: "" })).status, 400);
  assert.equal((await order([freeSeat], { phone: "123" })).status, 400);
  assert.equal((await order([-1])).status, 400);
  assert.equal((await order([freeSeat, freeSeat])).status, 400);
  const ok = await order([freeSeat]);
  assert.equal(ok.status, 201);
  assert.match(ok.json.orderId, /^FC-/);
  assert.ok(ok.json.total > 0);
  const again = await order([freeSeat]);
  assert.equal(again.status, 409);
  assert.equal(again.json.error, "seat_taken");
  const st = await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false });
  assert.ok(st.json.sold.includes(freeSeat));
});

test("цена считается на сервере: фиксированная цена сектора важнее тарифа", async () => {
  const seats = require("../lib/logic").SEATS;
  const st = (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json;
  const sold = new Set(st.sold);
  const seat = seats.find(s => !s.flag && !sold.has(s.i) && s.sector === "A3");
  const m = (await call("GET", "/api/admin/matches")).json.matches[0];
  const upd = await call("PUT", `/api/admin/matches/${matchId}`, { sectorPrices: { A3: 12345 } });
  assert.equal(upd.status, 200);
  const r = await order([seat.i]);
  assert.equal(r.status, 201);
  assert.equal(r.json.total, 12345);
  assert.equal(m.tiers.length >= 1, true);
});

test("закрытый сектор нельзя купить, после открытия можно", async () => {
  const seats = require("../lib/logic").SEATS;
  const st = (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json;
  const sold = new Set(st.sold);
  const seat = seats.find(s => !s.flag && !sold.has(s.i) && s.sector === "B3");
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { closedSectors: ["B3"] })).status, 200);
  const closed = await order([seat.i]);
  assert.equal(closed.status, 409);
  assert.equal(closed.json.error, "not_available");
  assert.ok((await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json.closedSectors.includes("B3"));
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { closedSectors: [] })).status, 200);
  assert.equal((await order([seat.i])).status, 201);
});

test("продажа приостановлена: покупка запрещена", async () => {
  await call("PUT", `/api/admin/matches/${matchId}`, { status: "closed" });
  const seats = require("../lib/logic").SEATS;
  const sold = new Set((await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json.sold);
  const seat = seats.find(s => !s.flag && !sold.has(s.i));
  assert.equal((await order([seat.i])).json.error, "sales_closed");
  await call("PUT", `/api/admin/matches/${matchId}`, { status: "on_sale" });
});

test("валидация матча: плохие данные отклоняются", async () => {
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { tiers: [{ label: "x", maxRow: 5, price: -1 }] })).status, 400);
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { closedSectors: ["ZZ9"] })).status, 400);
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { status: "hacked" })).status, 400);
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { sectorPrices: { A1: 1.5 } })).status, 400);
});

test("отмена заказа возвращает места в продажу", async () => {
  const orders = (await call("GET", `/api/admin/orders?matchId=${matchId}`)).json.orders;
  const o = orders.find(x => x.seats.some(s => s.i === freeSeat));
  assert.ok(o);
  assert.equal((await call("POST", `/api/admin/orders/${o.id}/cancel`, {})).status, 200);
  assert.equal((await call("POST", `/api/admin/orders/${o.id}/cancel`, {})).status, 409);
  const st = (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json;
  assert.equal(st.sold.includes(freeSeat), false);
  assert.equal((await order([freeSeat])).status, 201);
});

test("копия матча, удаление, CSV", async () => {
  const copy = await call("POST", "/api/admin/matches", { copyFrom: matchId });
  assert.equal(copy.status, 201);
  assert.equal(copy.json.status, "draft");
  assert.deepEqual(copy.json.tiers, (await call("GET", "/api/admin/matches")).json.matches.find(m => m.id === matchId).tiers);
  // черновик не виден публично
  assert.equal((await call("GET", `/api/matches/${copy.json.id}/state`, null, { cookie: false })).status, 404);
  assert.equal((await call("DELETE", `/api/admin/matches/${matchId}`)).status, 409);
  assert.equal((await call("DELETE", `/api/admin/matches/${copy.json.id}`)).status, 200);
  const csv = await call("GET", `/api/admin/orders.csv?matchId=${matchId}`);
  assert.equal(csv.status, 200);
  assert.match(csv.text, /Заказ;Дата/);
});

const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
let uploadedId;

test("борты: публичный плейлист и закрытое админ-API", async () => {
  const pub = await call("GET", "/api/boards", null, { cookie: false });
  assert.equal(pub.status, 200);
  assert.ok(pub.json.slides.length >= 2);
  assert.ok(pub.json.nextMatch && pub.json.nextMatch.startsAt);
  assert.equal((await call("GET", "/api/admin/boards", null, { cookie: false })).status, 401);
  assert.equal((await call("PUT", "/api/admin/boards", { slides: [] }, { cookie: false })).status, 401);
  assert.equal((await call("POST", "/api/admin/media", { data: PNG_1X1 }, { cookie: false })).status, 401);
});

test("загрузка картинок: только настоящие PNG/JPG/WebP", async () => {
  assert.equal((await call("POST", "/api/admin/media", { data: Buffer.from("<svg onload=alert(1)>".repeat(10)).toString("base64") })).status, 400);
  assert.equal((await call("POST", "/api/admin/media", { data: "это не base64, а просто длинная строка без смысла, которую нельзя принять" })).status, 400);
  assert.equal((await call("POST", "/api/admin/media", {})).status, 400);
  const ok = await call("POST", "/api/admin/media", { data: PNG_1X1 });
  assert.equal(ok.status, 201);
  assert.match(ok.json.id, /^[a-f0-9]{16}\.png$/);
  uploadedId = ok.json.id;
  const img = await call("GET", `/media/${uploadedId}`, null, { cookie: false });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.match(img.headers.get("content-security-policy"), /sandbox/);
  for (const bad of ["../server.js", "..%2Fserver.js", "abc.png", "0000000000000000.svg"]) {
    assert.equal((await call("GET", `/media/${bad}`, null, { cookie: false })).status, 404, bad);
  }
});

test("плейлист бортов: проверка, сохранение, выключенные слайды не публикуются", async () => {
  assert.equal((await call("PUT", "/api/admin/boards", { slides: [{ kind: "hack", duration: 5 }] })).status, 400);
  assert.equal((await call("PUT", "/api/admin/boards", { slides: [{ kind: "text", text: "x", duration: 1 }] })).status, 400);
  assert.equal((await call("PUT", "/api/admin/boards", { slides: [{ kind: "text", text: "", duration: 5 }] })).status, 400);
  assert.equal((await call("PUT", "/api/admin/boards", { slides: [{ kind: "image", imageId: "0123456789abcdef.png", duration: 5 }] })).status, 400);
  const slides = [
    { kind: "text", group: "club", name: "Привет", text: "ПРИВЕТ, СЕМЕЙ", duration: 6, enabled: true },
    { kind: "image", group: "sponsor", name: "Спонсор", imageId: uploadedId, fit: "contain", duration: 8, enabled: true },
    { kind: "match", lang: "kk", duration: 5, enabled: false },
  ];
  const put = await call("PUT", "/api/admin/boards", { slides });
  assert.equal(put.status, 200);
  assert.equal(put.json.slides.length, 3);
  assert.equal(put.json.slides[1].imageUrl, `/media/${uploadedId}`);
  const pub = (await call("GET", "/api/boards", null, { cookie: false })).json;
  assert.equal(pub.slides.length, 2, "выключенный слайд не отдаётся");
  assert.equal(pub.slides[0].text, "ПРИВЕТ, СЕМЕЙ");
  assert.equal((await call("PUT", "/api/admin/boards", { slides: new Array(41).fill({ kind: "text", text: "x", duration: 5 }) })).status, 400);
});

test("картинка куба и логотип соперника у матча", async () => {
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { cubeImage: "0123456789abcdef.png" })).status, 400);
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { awayLogo: "../../etc/passwd" })).status, 400);
  const ok = await call("PUT", `/api/admin/matches/${matchId}`, { cubeImage: uploadedId, awayLogo: uploadedId, cubeInfo: false });
  assert.equal(ok.status, 200);
  const st = (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json;
  assert.equal(st.match.cubeImage, `/media/${uploadedId}`);
  assert.equal(st.match.cubeInfo, false);
  const nm = (await call("GET", "/api/boards", null, { cookie: false })).json.nextMatch;
  assert.equal(nm.awayLogo, `/media/${uploadedId}`);
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { cubeImage: null })).status, 200);
});

const orderVip = async (vip, seats = []) => call("POST", `/api/matches/${matchId}/orders`, { seats, vip, ...freshBuyer(), pow: await solved() }, { cookie: false });
const vipState = async () => (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json.vip;

test("VIP: по умолчанию ложи 2–4 открыты (9, 15, 15 мест), VIP 1 не продаётся", async () => {
  const v = await vipState();
  assert.equal(v["VIP 1"].open, false);
  assert.deepEqual([v["VIP 2"].seats, v["VIP 3"].seats, v["VIP 4"].seats], [9, 15, 15]);
  assert.ok(v["VIP 2"].open && v["VIP 3"].open && v["VIP 4"].open);
  assert.deepEqual([v["VIP 2"].mode, v["VIP 3"].mode, v["VIP 4"].mode], ["whole", "whole", "seats"]);
  assert.deepEqual([v["VIP 2"].boxPrice, v["VIP 3"].boxPrice, v["VIP 4"].seatPrice], [300000, 300000, 15000]);
  assert.equal((await orderVip([{ box: "VIP 1", seats: [1] }])).status, 409);
  assert.equal((await orderVip([{ box: "VIP 1", whole: true }])).status, 409);
  const both = { open: true, mode: "both", seatPrice: 30000, boxPrice: null };
  const put = await call("PUT", `/api/admin/matches/${matchId}`, { vip: { "VIP 2": { ...both, seats: 9 }, "VIP 3": { ...both, seats: 15 }, "VIP 4": { ...both, seats: 15 } } });
  assert.equal(put.status, 200);
});

test("VIP: описания лож (фото, удобства) читаются всеми и правятся только админом", async () => {
  const pub = await call("GET", "/api/vip-info", null, { cookie: false });
  assert.equal(pub.status, 200);
  const b = pub.json.boxes;
  assert.deepEqual(Object.keys(b), ["VIP 1", "VIP 2", "VIP 3", "VIP 4"]);
  assert.ok(b["VIP 2"].photos.length >= 2 && b["VIP 2"].features.length > 3 && b["VIP 2"].tag === "С едой");
  for (const u of Object.values(b).flatMap(x => [...x.photos, ...x.menuPhotos])) {
    const r = await call("GET", u, null, { cookie: false });
    assert.equal(r.status, 200, u);
  }
  assert.equal((await call("PUT", "/api/admin/vip-info", { boxes: { "VIP 2": { tag: "X" } } }, { cookie: false })).status, 401);
  for (const bad of [{ "VIP 9": { tag: "x" } }, { "VIP 2": { photos: ["http://evil.example/a.jpg"] } }, { "VIP 2": { photos: ["/media/0000000000000000.png"] } }, { "VIP 2": { features: "нет" } }]) {
    assert.equal((await call("PUT", "/api/admin/vip-info", { boxes: bad })).status, 400, JSON.stringify(bad));
  }
  const ok = await call("PUT", "/api/admin/vip-info", { boxes: { "VIP 2": { tag: "С едой и напитками", description: "Новое описание", features: ["Стол", "  ", "ТВ"], photos: ["/vip/vip2-2.jpg"] } } });
  assert.equal(ok.status, 200);
  const after = (await call("GET", "/api/vip-info", null, { cookie: false })).json.boxes["VIP 2"];
  assert.equal(after.tag, "С едой и напитками");
  assert.deepEqual(after.features, ["Стол", "ТВ"]);
  assert.deepEqual(after.photos, ["/vip/vip2-2.jpg"]);
  assert.ok(after.menuPhotos.length > 0, "не тронутые поля остаются");
});

test("VIP: покупка по местам и целиком, повторная продажа и частично проданная ложа", async () => {
  const bySeats = await orderVip([{ box: "VIP 2", seats: [1, 2] }]);
  assert.equal(bySeats.status, 201);
  assert.equal(bySeats.json.total, 60000);
  const again = await orderVip([{ box: "VIP 2", seats: [2, 3] }]);
  assert.equal(again.status, 409);
  assert.deepEqual(again.json.vip, ["VIP 2"]);
  assert.equal((await orderVip([{ box: "VIP 2", whole: true }])).status, 409, "ложа с проданными местами целиком не продаётся");
  assert.equal((await orderVip([{ box: "VIP 2", seats: [10] }])).status, 400, "такого места нет");
  assert.equal((await orderVip([{ box: "VIP 3", seats: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }])).status, 400, "больше лимита мест в заказе");
  const whole = await orderVip([{ box: "VIP 3", whole: true }]);
  assert.equal(whole.status, 201);
  assert.equal(whole.json.total, 450000);
  const v = await vipState();
  assert.deepEqual(v["VIP 2"].sold, [1, 2]);
  assert.equal(v["VIP 3"].sold.length, 15);
  assert.equal((await orderVip([{ box: "VIP 3", seats: [5] }])).status, 409);
});

test("VIP: режимы продажи, цены и количество мест меняются из админки", async () => {
  const bad = [
    { vip: { "VIP 9": { open: true, seats: 5, mode: "both", seatPrice: 1, boxPrice: null } } },
    { vip: { "VIP 4": { open: true, seats: 41, mode: "both", seatPrice: 1, boxPrice: null } } },
    { vip: { "VIP 4": { open: true, seats: 5, mode: "хаос", seatPrice: 1, boxPrice: null } } },
    { vip: { "VIP 4": { open: true, seats: 5, mode: "both", seatPrice: -5, boxPrice: null } } },
  ];
  for (const b of bad) assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, b)).status, 400);
  const put = await call("PUT", `/api/admin/matches/${matchId}`, { vip: { "VIP 4": { open: true, seats: 12, mode: "whole", seatPrice: 20000, boxPrice: 200000 } } });
  assert.equal(put.status, 200);
  const v = await vipState();
  assert.equal(v["VIP 4"].seats, 12);
  assert.equal(v["VIP 4"].boxPrice, 200000);
  assert.equal((await orderVip([{ box: "VIP 4", seats: [1] }])).status, 409, "ложа только целиком");
  const whole = await orderVip([{ box: "VIP 4", whole: true }]);
  assert.equal(whole.status, 201);
  assert.equal(whole.json.total, 200000);

  // VIP 1 открывается и продаётся только по местам
  await call("PUT", `/api/admin/matches/${matchId}`, { vip: { "VIP 1": { open: true, seats: 6, mode: "seats", seatPrice: 50000, boxPrice: null } } });
  assert.equal((await orderVip([{ box: "VIP 1", whole: true }])).status, 409);
  const one = await orderVip([{ box: "VIP 1", seats: [3] }]);
  assert.equal(one.status, 201);
  assert.equal(one.json.total, 50000);
  // ложа закрыта админом — купить нельзя
  await call("PUT", `/api/admin/matches/${matchId}`, { vip: { "VIP 1": { open: false, seats: 6, mode: "seats", seatPrice: 50000, boxPrice: null } } });
  assert.equal((await orderVip([{ box: "VIP 1", seats: [4] }])).status, 409);
});

test("VIP: отмена заказа освобождает ложу, заказ виден в списке и CSV", async () => {
  const orders = (await call("GET", `/api/admin/orders?matchId=${matchId}`)).json.orders;
  const o = orders.find(x => (x.vip || []).some(v => v.box === "VIP 3" && v.whole));
  assert.ok(o);
  assert.match(o.seatsText, /VIP 3 целиком/);
  assert.equal((await call("POST", `/api/admin/orders/${o.id}/cancel`, {})).status, 200);
  assert.equal((await vipState())["VIP 3"].sold.length, 0);
  assert.equal((await orderVip([{ box: "VIP 3", seats: [1, 2] }])).status, 201);
  const csv = await call("GET", `/api/admin/orders.csv?matchId=${matchId}`);
  assert.match(csv.text, /VIP 3·места 1,2/);
});

test("статика: админка отдаётся, серверные файлы — нет", async () => {
  assert.equal((await call("GET", "/admin", null, { cookie: false })).status, 200);
  assert.equal((await call("GET", "/", null, { cookie: false })).status, 200);
  for (const f of ["/server.js", "/package.json", "/lib/store.js", "/data/db.json", "/.env"]) {
    assert.equal((await call("GET", f, null, { cookie: false })).status, 404, f);
  }
});

// ---------- билеты и вход ----------
const freshSeats = async n => {
  const st = (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json;
  const sold = new Set(st.sold), closed = new Set(st.closedSectors), out = [];
  for (const s of require("../lib/logic").SEATS) if (!s.flag && !sold.has(s.i) && !closed.has(s.sector) && out.length < n) out.push(s.i);
  return out;
};
let staffCookie = "", ticketOrder = null;
const chk = (code, extra = {}) => call("POST", "/api/staff/checkin", { code, matchId, gate: "Вход 1", ...extra }, { cookie: false, headers: { Cookie: staffCookie } });
const flipLast = code => code.slice(0, 15) + (code[15] === "A" ? "B" : "A");

test("билеты: на каждое место свой билет, страница, QR и PDF открываются без входа", async () => {
  const r = await buy(await freshSeats(2));
  assert.equal(r.tickets.length, 2);
  ticketOrder = { orderId: r.orderId, tickets: r.tickets };
  const [a] = r.tickets;
  assert.match(a.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/);
  assert.equal(a.url, `/t/${a.code}`);
  assert.match(a.label, /^Сектор .+ · ряд \d+ · место \d+$/);
  const info = await call("GET", `/api/tickets/${a.code}`, null, { cookie: false });
  assert.equal(info.status, 200);
  assert.equal(info.json.status, "valid");
  assert.equal(info.json.match.id, matchId);
  assert.equal(info.json.holder, "Иван Петров");
  assert.equal(info.json.place.kind, "seat");
  assert.ok(info.json.entrances.length >= 1);
  assert.ok(info.json.qr.n >= 21 && info.json.qr.bits.length === info.json.qr.n ** 2);
  assert.equal(info.json.phone, undefined, "телефон покупателя не отдаётся");
  assert.equal(info.json.email, undefined, "почта покупателя не отдаётся");
  const qr = await call("GET", `/api/tickets/${a.code}/qr.png`, null, { cookie: false });
  assert.equal(qr.status, 200);
  assert.match(qr.headers.get("content-type"), /image\/png/);
  const page = await call("GET", `/t/${a.code}`, null, { cookie: false });
  assert.equal(page.status, 200);
  assert.match(page.text, /Скачать PDF/);
  assert.equal((await call("GET", `/T/${a.code}`, null, { cookie: false })).status, 200, "ссылка из QR заглавными тоже открывается");
  const pdf = await fetch(`${BASE}/api/tickets/${a.code}/ticket.pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
});

test("билеты: подделанный и чужой код не находится", async () => {
  const [a] = ticketOrder.tickets;
  assert.equal((await call("GET", `/api/tickets/${flipLast(a.code)}`, null, { cookie: false })).status, 404);
  assert.equal((await call("GET", "/api/tickets/ABCDEFGHJKLMNPQR", null, { cookie: false })).status, 404);
  assert.equal((await call("GET", "/api/tickets/%20%20", null, { cookie: false })).status, 404);
});

test("сканер: отдельный пароль, без входа проверка закрыта, пароль админа не подходит", async () => {
  assert.equal((await call("POST", "/api/staff/login", { password: "pw-for-tests" }, { cookie: false })).status, 401);
  assert.equal((await call("GET", "/api/staff/me", null, { cookie: false })).status, 401);
  assert.equal((await call("POST", "/api/staff/checkin", { code: "x" }, { cookie: false })).status, 401);
  const ok = await call("POST", "/api/staff/login", { password: "staff-pw-tests" }, { cookie: false });
  assert.equal(ok.status, 200);
  const set = ok.headers.get("set-cookie");
  assert.match(set, /HttpOnly/);
  assert.match(set, /Path=\/api\/staff/);
  staffCookie = set.split(";")[0];
  const me = await call("GET", "/api/staff/me", null, { cookie: false, headers: { Cookie: staffCookie } });
  assert.equal(me.status, 200);
  assert.ok(me.json.matches.some(m => m.id === matchId));
});

test("сканер: первый вход проходит, повтор отклоняется, подделка не проходит, ввод в другом виде принимается", async () => {
  const [a, b] = ticketOrder.tickets;
  const first = await chk(a.code);
  assert.equal(first.json.result, "ok");
  assert.equal(first.json.ticket.usedBy, "Вход 1");
  assert.equal(first.json.ticket.status, "used");
  const again = await chk(a.code);
  assert.equal(again.json.result, "used");
  assert.ok(again.json.ticket.usedAt);
  assert.equal((await chk(flipLast(b.code))).json.result, "invalid");
  const pretty = b.code.replace(/(.{4})(?=.)/g, "$1-").toLowerCase();
  assert.equal((await chk(pretty)).json.result, "ok");
  assert.equal((await call("POST", "/api/staff/checkin", { code: a.code, matchId: "m_none" }, { cookie: false, headers: { Cookie: staffCookie } })).status, 400);
});

test("сканер: отменённый заказ не пропускает по своим билетам", async () => {
  const o = await buy(await freshSeats(1));
  const code = o.tickets[0].code;
  assert.equal((await call("POST", `/api/admin/orders/${o.orderId}/cancel`, {})).status, 200);
  assert.equal((await chk(code)).json.result, "cancelled");
  assert.equal((await call("GET", `/api/tickets/${code}`, null, { cookie: false })).json.status, "cancelled");
});

test("админ: сброс входа возвращает билет в действие, в списке заказов видны входы", async () => {
  const [a] = ticketOrder.tickets;
  const r = await call("POST", `/api/admin/tickets/${a.code}/reset`, {});
  assert.equal(r.status, 200);
  assert.equal(r.json.status, "valid");
  assert.equal((await call("POST", `/api/admin/tickets/${a.code}/reset`, {}, { cookie: false })).status, 401);
  assert.equal((await chk(a.code)).json.result, "ok");
  const list = await call("GET", `/api/admin/orders?matchId=${matchId}`);
  const mine = list.json.orders.find(x => x.id === ticketOrder.orderId);
  assert.equal(mine.ticketsTotal, 2);
  assert.equal(mine.ticketsUsed, 2);
});

test("письмо и SMS: без SMTP и SMS-провайдера статус «skipped», билеты всё равно на странице заказа", async () => {
  const o = await buy(await freshSeats(1), { email: "buyer2@example.com" });
  await new Promise(r => setTimeout(r, 300));
  const mine = (await call("GET", `/api/admin/orders?matchId=${matchId}`)).json.orders.find(x => x.id === o.orderId);
  assert.equal(mine.delivery.email, "skipped");
  assert.equal(mine.delivery.sms, "skipped");
  assert.equal(mine.accessKey, undefined, "ключ заказа не уходит даже в админку");
  assert.equal(mine.payment.token, undefined);
  const again = await call("POST", `/api/admin/orders/${o.orderId}/resend`, {});
  assert.equal(again.status, 200);
  assert.equal(again.json.delivery.email, "skipped");
  assert.equal(o.view.tickets.length, 1);
});

test("вход: второй матч, билет на чужой матч не проходит", async () => {
  const c = await call("POST", "/api/admin/matches", { copyFrom: matchId, status: "on_sale" });
  assert.equal(c.status, 201);
  const other = c.json.id;
  const [, b] = ticketOrder.tickets;
  const r = await call("POST", "/api/staff/checkin", { code: b.code, matchId: other }, { cookie: false, headers: { Cookie: staffCookie } });
  assert.equal(r.json.result, "wrong_match");
  assert.equal(r.json.ticket.match.id, matchId);
  assert.equal((await call("DELETE", `/api/admin/matches/${other}`)).status, 200);
});

// ---------- схема арены и «Как пройти» ----------
test("схема: сводка по секторам и ложам, закрытый сектор не продаётся", async () => {
  const r = await call("GET", `/api/matches/${matchId}/sectors`, null, { cookie: false });
  assert.equal(r.status, 200);
  const names = require("../lib/logic").SECTOR_NAMES;
  assert.deepEqual(Object.keys(r.json.sectors).sort(), [...names].sort());
  for (const s of Object.values(r.json.sectors)) {
    assert.ok(s.total > 0 && s.free <= s.total);
    assert.ok(["lower", "upper"].includes(s.tier));
    if (s.free) assert.ok(s.minPrice <= s.maxPrice);
  }
  assert.equal(Object.keys(r.json.vip).length, 4);
  assert.equal(r.json.vip["VIP 1"].open, false);
  assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { closedSectors: ["C8"] })).status, 200);
  const r2 = await call("GET", `/api/matches/${matchId}/sectors`, null, { cookie: false });
  assert.equal(r2.json.sectors.C8.closed, true);
  assert.equal(r2.json.sectors.C8.free, 0);
  await call("PUT", `/api/admin/matches/${matchId}`, { closedSectors: [] });
});

test("как пройти: текст читается всеми, правка только из админки, неизвестный сектор отклоняется", async () => {
  const pub = await call("GET", "/api/visit", null, { cookie: false });
  assert.equal(pub.status, 200);
  assert.ok(pub.json.visit.entrances.length >= 1);
  assert.equal((await call("PUT", "/api/admin/visit", { visit: { doorsOpen: "x" } }, { cookie: false })).status, 401);
  const bad = await call("PUT", "/api/admin/visit", { visit: { entrances: [{ name: "Север", angle: 10, sectors: "Z9" }] } });
  assert.equal(bad.status, 400);
  const ok = await call("PUT", "/api/admin/visit", { visit: {
    doorsOpen: "за 90 минут до начала",
    entrances: [{ name: "Главный вход", angle: 90, sectors: ["*"] }, { name: "Западный вход", angle: 180, sectors: "D2, D4, VIP 2" }],
    rules: ["Без алкоголя"], activities: [{ title: "Фан-зона", text: "Розыгрыши" }],
  } });
  assert.equal(ok.status, 200);
  const after = await call("GET", "/api/visit", null, { cookie: false });
  assert.equal(after.json.visit.entrances[1].name, "Западный вход");
  assert.deepEqual(after.json.visit.entrances[1].sectors, ["D2", "D4", "VIP 2"]);
});

test("как пройти: маршрут на билете называет вход, ярус и место", async () => {
  const [a] = ticketOrder.tickets;
  const info = await call("GET", `/api/tickets/${a.code}`, null, { cookie: false });
  assert.ok(Array.isArray(info.json.route) && info.json.route.length >= 2);
  assert.match(info.json.route[0], /^Вход: /);
  assert.ok(info.json.route.some(s => /Ряд \d+, место \d+/.test(s)));
  assert.ok(info.json.route.some(s => /ярус/.test(s)));
});

test("активности: у матча по умолчанию 27 точек с карт и фудкорт, у каждой этаж, вид и координаты", async () => {
  const r = await call("GET", `/api/matches/${matchId}/activities`, null, { cookie: false });
  assert.equal(r.status, 200);
  const acts = r.json.activities;
  assert.equal(acts.length, 28);
  assert.equal(new Set(acts.map(a => a.num)).size, 28, "номера уникальны");
  assert.equal(acts.filter(a => a.level === 1).length, 13);
  assert.equal(acts.filter(a => a.level === 2).length, 15);
  assert.ok(acts.every(a => Number.isFinite(a.x) && Number.isFinite(a.z) && r.json.kinds[a.kind]));
  assert.equal(acts.find(a => a.num === 4).kind, "car");
  assert.equal(acts.find(a => a.num === 17).kind, "board", "«раскрасок» — не напитки");
  assert.ok(acts.some(a => a.kind === "food" && a.level === 2));
});

test("активности: свои у каждого матча, правятся вместе с матчем, ошибки отклоняются", async () => {
  const bad = [
    [{ num: 3, title: "А", x: 40, z: 0 }, { num: 3, title: "Б", x: 41, z: 0 }],
    [{ num: 5, title: "А", x: 400, z: 0 }],
    [{ num: 0, title: "А", x: 40, z: 0 }],
  ];
  for (const b of bad) assert.equal((await call("PUT", `/api/admin/matches/${matchId}`, { activities: b })).status, 400, JSON.stringify(b));
  const c = await call("POST", "/api/admin/matches", { copyFrom: matchId, status: "on_sale" });
  assert.equal(c.status, 201);
  const other = c.json.id;
  const ok = await call("PUT", `/api/admin/matches/${matchId}`, { activities: [{ num: 5, title: "Фаншоп", text: "Футболки", level: 2, kind: "шкаф", x: -41.26, z: 3.04, rot: 370 }] });
  assert.equal(ok.status, 200);
  const mine = (await call("GET", `/api/matches/${matchId}/activities`, null, { cookie: false })).json.activities;
  assert.deepEqual(mine, [{ num: 5, title: "Фаншоп", text: "Футболки", level: 2, kind: "shop", x: -41.3, z: 3, rot: 10 }]);
  const theirs = (await call("GET", `/api/matches/${other}/activities`, null, { cookie: false })).json.activities;
  assert.equal(theirs.length, 28, "у копии матча свой список");
  assert.equal((await call("DELETE", `/api/admin/matches/${other}`)).status, 200);
});

// ---------- оплата (тестовый режим повторяет Tarlan Payments) ----------
test("оплата: режим в публичном API, без почты и согласия заказ не принимается", async () => {
  const list = await call("GET", "/api/matches", null, { cookie: false });
  assert.equal(list.json.paymentMode, "test");
  const [s] = await freshSeats(1);
  assert.equal((await order([s], { consent: false })).json.error, "consent_required");
  assert.equal((await order([s], { consent: "да" })).json.error, "consent_required");
  assert.equal((await order([s], { email: "" })).json.error, "bad_email");
  assert.equal((await order([s], { email: "не почта" })).json.error, "bad_email");
});

test("оплата: заказ ждёт оплату и держит места, билетов до оплаты нет", async () => {
  const [s] = await freshSeats(1);
  const r = await order([s]);
  assert.equal(r.status, 201);
  assert.equal(r.json.status, "pending");
  assert.match(r.json.payUrl, /\/pay\/test\/FC-[0-9A-F]{8}\/[0-9a-f]{24}$/);
  assert.match(r.json.orderUrl, /\/order\/FC-[0-9A-F]{8}\/[0-9a-f]{32}$/);
  assert.ok(new Date(r.json.expiresAt) > new Date());
  const st = (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json;
  assert.ok(st.sold.includes(s), "место на брони не продаётся другим");
  assert.equal((await order([s])).json.error, "seat_taken");
  const view = await call("GET", orderPath(r), null, { cookie: false });
  assert.equal(view.json.status, "pending");
  assert.equal(view.json.tickets.length, 0);
  assert.equal(view.json.pdfUrl, null);
  assert.ok(view.json.payUrl);
  assert.match(view.json.email, /•••@example\.com$/, "почта на странице заказа замаскирована");
  const wrongKey = orderPath(r).replace(/[0-9a-f]{32}$/, "0".repeat(32));
  assert.equal((await call("GET", wrongKey, null, { cookie: false })).status, 404);
  const page = await call("GET", new URL(r.json.payUrl).pathname, null, { cookie: false });
  assert.equal(page.status, 200);
  assert.match(page.text, /Тестовый режим оплаты/);
});

test("оплата: отказ освобождает места, повторно оплатить нельзя", async () => {
  const [s] = await freshSeats(1);
  const r = await order([s]);
  const fail = await call("POST", payPath(r), { result: "failed" }, { cookie: false });
  assert.equal(fail.json.status, "failed");
  assert.equal(fail.json.returnUrl, r.json.orderUrl);
  const st = (await call("GET", `/api/matches/${matchId}/state`, null, { cookie: false })).json;
  assert.ok(!st.sold.includes(s), "после отказа место снова в продаже");
  assert.equal((await call("POST", payPath(r), { result: "success" }, { cookie: false })).status, 409);
  assert.equal((await call("GET", orderPath(r), null, { cookie: false })).json.status, "failed");
  assert.equal((await order([s])).status, 201);
});

test("оплата: успех выпускает билеты один раз, PDF заказа только по ключу", async () => {
  const b = await buy(await freshSeats(3));
  assert.equal(b.view.status, "paid");
  assert.equal(b.tickets.length, 3);
  assert.ok(b.view.maskedPan);
  assert.equal((await call("POST", payPath(b.created), { result: "success" }, { cookie: false })).status, 409, "второй раз билеты не выпускаются");
  assert.equal((await call("GET", orderPath(b.created), null, { cookie: false })).json.tickets.length, 3);
  const pdf = await fetch(BASE + b.view.pdfUrl);
  assert.equal(pdf.status, 200);
  const buf = Buffer.from(await pdf.arrayBuffer());
  assert.equal(buf.subarray(0, 5).toString(), "%PDF-");
  assert.equal((buf.toString("latin1").match(/\/Type \/Page\b/g) || []).length, 3, "по странице на билет");
  assert.equal((await fetch(BASE + b.view.pdfUrl.replace(/[0-9a-f]{32}/, "f".repeat(32)))).status, 404);
  const list = (await call("GET", `/api/admin/orders?matchId=${matchId}`)).json.orders.find(x => x.id === b.orderId);
  assert.equal(list.status, "paid");
  assert.equal(list.payment.provider, "test");
  assert.ok(list.payment.transactionId);
  const csv = await call("GET", `/api/admin/orders.csv?matchId=${matchId}`);
  assert.match(csv.text, new RegExp(`${b.orderId};[^\\n]*;оплачен;тест;\\d+;4405`));
});

test("оплата: callback с неверной подписью отклоняется и не меняет заказ", async () => {
  const r = await order(await freshSeats(1));
  const body = { project_reference_id: r.json.orderId, status_code: "success", amount: r.json.total, transaction_id: 1 };
  assert.equal((await call("POST", "/api/payments/tarlan/callback", body, { cookie: false, headers: { Authorization: "Bearer " + "0".repeat(64) } })).status, 401);
  assert.equal((await call("POST", "/api/payments/tarlan/callback", body, { cookie: false })).status, 401);
  assert.equal((await call("GET", orderPath(r), null, { cookie: false })).json.status, "pending");
  assert.equal((await call("GET", "/api/pay/test/FC-00000000/" + "0".repeat(24), null, { cookie: false })).status, 404);
});

test("подпись Tarlan: тело без additional_data и пустых строк, ключи по алфавиту, base64 + секрет, SHA-256", () => {
  const crypto = require("node:crypto");
  const { signature } = require("../lib/payments");
  const body = { project_id: 1, merchant_id: 1, project_client_id: "9999", description: "", additional_data: { key: "x" } };
  const want = crypto.createHash("sha256").update(Buffer.from('{"merchant_id":1,"project_client_id":"9999","project_id":1}').toString("base64") + "12345").digest("hex");
  assert.equal(signature(body, "12345"), want);
  assert.notEqual(signature({ ...body, project_id: 2 }, "12345"), want);
});

test("QR билета: с пустым центром под логотип читается сканером", () => {
  const jsQR = require("jsqr");
  const { qrText, qrMatrix } = require("../lib/qr-art");
  for (const base of ["https://arena-3d-tickets-production.up.railway.app", "https://tickets.fcsemey.kz"]) {
    const text = qrText(base, "K7PMQX3AB9CDE2FG"), m = qrMatrix(text), px = 5, q = 4, W = (m.n + 2 * q) * px;
    const data = new Uint8ClampedArray(W * W * 4).fill(255);
    for (let r = 0; r < m.n; r++) for (let c = 0; c < m.n; c++) if (m.bits[r * m.n + c] === "1")
      for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) { const i = (((r + q) * px + y) * W + (c + q) * px + x) * 4; data[i] = data[i + 1] = data[i + 2] = 10; }
    const res = jsQR(data, W, W);
    assert.ok(res, base);
    assert.equal(res.data, text);
    assert.match(res.data, /\/T\/K7PMQX3AB9CDE2FG$/);
  }
});

// ---------- валидаторы ----------
let validator, vPassword, vCookie = "";
test("валидаторы: админ создаёт логин, пароль выдаётся один раз, логины не повторяются", async () => {
  assert.equal((await call("GET", "/api/admin/validators", null, { cookie: false })).status, 401);
  assert.equal((await call("POST", "/api/admin/validators", { name: "А", login: "x" })).status, 400);
  const r = await call("POST", "/api/admin/validators", { name: "Айгерим Сапарова", login: "Aigerim" });
  assert.equal(r.status, 201);
  validator = r.json.validator; vPassword = r.json.password;
  assert.equal(validator.login, "aigerim");
  assert.match(vPassword, /^[a-z2-9]{10}$/);
  assert.equal((await call("POST", "/api/admin/validators", { name: "Другая", login: "aigerim" })).status, 400);
  const list = (await call("GET", "/api/admin/validators")).json.validators;
  assert.equal(list.length, 1);
  assert.equal(list[0].hash, undefined, "хеш пароля не отдаётся");
  assert.equal(list[0].salt, undefined);
});

test("валидаторы: вход по логину, проверка записывается на валидатора, журнал по матчу", async () => {
  assert.equal((await call("POST", "/api/staff/login", { login: "aigerim", password: "wrong-pass" }, { cookie: false })).status, 401);
  const ok = await call("POST", "/api/staff/login", { login: "AIGERIM", password: vPassword }, { cookie: false });
  assert.equal(ok.status, 200);
  vCookie = ok.headers.get("set-cookie").split(";")[0];
  const me = await call("GET", "/api/staff/me", null, { cookie: false, headers: { Cookie: vCookie } });
  assert.equal(me.json.staff.name, "Айгерим Сапарова");
  const b = await buy(await freshSeats(1));
  const code = b.tickets[0].code;
  const pass = await call("POST", "/api/staff/checkin", { code, matchId, gate: "Главный вход" }, { cookie: false, headers: { Cookie: vCookie } });
  assert.equal(pass.json.result, "ok");
  assert.equal(pass.json.ticket.usedStaff, "Айгерим Сапарова");
  const again = await call("POST", "/api/staff/checkin", { code: `HTTPS://EXAMPLE.KZ/T/${code}`.replace(/.*\/T\//, ""), matchId, gate: "Главный вход" }, { cookie: false, headers: { Cookie: vCookie } });
  assert.equal(again.json.result, "used");
  const log = (await call("GET", `/api/admin/scans?matchId=${matchId}`)).json;
  assert.ok(log.summary.ok >= 1);
  assert.ok(log.summary.byStaff["Айгерим Сапарова"] >= 1);
  assert.ok(log.summary.byGate["Главный вход"] >= 1);
  assert.equal(log.scans[0].result, "used");
  assert.equal(log.scans[0].staff, "Айгерим Сапарова");
});

test("валидаторы: отключённый сразу теряет доступ, новый пароль заменяет старый", async () => {
  assert.equal((await call("PATCH", `/api/admin/validators/${validator.id}`, { active: false })).status, 200);
  assert.equal((await call("GET", "/api/staff/me", null, { cookie: false, headers: { Cookie: vCookie } })).status, 401);
  assert.equal((await call("POST", "/api/staff/login", { login: "aigerim", password: vPassword }, { cookie: false })).status, 401);
  await call("PATCH", `/api/admin/validators/${validator.id}`, { active: true });
  assert.equal((await call("GET", "/api/staff/me", null, { cookie: false, headers: { Cookie: vCookie } })).status, 200);
  const np = await call("POST", `/api/admin/validators/${validator.id}/password`, {});
  assert.equal(np.status, 200);
  assert.equal((await call("POST", "/api/staff/login", { login: "aigerim", password: vPassword }, { cookie: false })).status, 401);
  assert.equal((await call("POST", "/api/staff/login", { login: "aigerim", password: np.json.password }, { cookie: false })).status, 200);
  assert.equal((await call("DELETE", `/api/admin/validators/${validator.id}`)).status, 200);
  assert.equal((await call("GET", "/api/staff/me", null, { cookie: false, headers: { Cookie: vCookie } })).status, 401);
  const guide = await call("GET", "/scan-guide", null, { cookie: false });
  assert.equal(guide.status, 200);
  assert.match(guide.text, /Инструкция для валидатора/);
});
test("проверка перед списанием (confirm_url): бронь своя — можно, оплачен или нет заказа — нельзя", async () => {
  const conf = id => call("GET", `/api/payments/tarlan/confirm?type=in&project_reference_id=${id}`, null, { cookie: false });
  const r = await order(await freshSeats(1));
  const ok = await conf(r.json.orderId);
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(ok.json).sort(), ["id", "is_payble", "message", "status"]);
  assert.equal(ok.json.is_payble, true);
  assert.equal(ok.json.id, r.json.orderId);
  assert.equal((await conf("FC-00000000")).json.is_payble, false);
  const b = await buy(await freshSeats(1));
  assert.equal((await conf(b.orderId)).json.is_payble, false, "второй раз оплатить нельзя");
});

// отдельный сервер с бронью на 1 секунду: что будет, если человек заплатил после конца брони
test("бронь истекла: место купил другой — оплата отклоняется до списания; место свободно — оплата проходит", async () => {
  const port = PORT + 100, base = `http://127.0.0.1:${port}`, data = DATA + ".hold.json";
  fs.rmSync(data, { force: true });
  const p = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(port), DATA_FILE: data, MEDIA_DIR: MEDIA + "-hold", ORDER_RATE_LIMIT: "1000", ADMIN_PASSWORD: "x-admin-pw", SESSION_SECRET: "s", DATABASE_URL: "", SMTP_URL: "", ALLOW_TEST_PAYMENTS: "1", PAYMENT_HOLD_SEC: "1", SWEEP_MS: "200" },
    stdio: "ignore",
  });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(base + "/healthz")).ok) break; } catch (_) { /* ждём */ } await new Promise(r => setTimeout(r, 100)); }
    const j = async (method, url, body) => { const r = await fetch(base + url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
    const mid = (await j("GET", "/api/matches")).json.matches[0].id;
    const sold = new Set((await j("GET", `/api/matches/${mid}/state`)).json.sold);
    const [s1, s2] = require("../lib/logic").SEATS.filter(s => !s.flag && !sold.has(s.i)).slice(0, 2).map(s => s.i);
    const make = async seat => { const ch = await j("GET", "/api/challenge"); return j("POST", `/api/matches/${mid}/orders`, { seats: [seat], ...freshBuyer(), pow: { id: ch.json.id, nonce: POW.solve(ch.json.prefix, ch.json.bits) } }); };
    const pay = r => j("POST", new URL(r.json.payUrl).pathname.replace("/pay/test/", "/api/pay/test/"), { result: "success" });
    const view = r => j("GET", new URL(r.json.orderUrl).pathname.replace("/order/", "/api/orders/"));

    const slow = await make(s1);
    await new Promise(r => setTimeout(r, 1600));
    assert.equal((await view(slow)).json.status, "expired");
    assert.ok(!(await j("GET", `/api/matches/${mid}/state`)).json.sold.includes(s1), "после конца брони место снова в продаже");
    const fast = await make(s1);
    assert.equal(fast.status, 201, "другой покупатель забирает место");
    const late = await pay(slow);
    assert.equal(late.json.declined, "seats_taken", "опоздавшая оплата отклонена до списания денег");
    assert.equal((await view(slow)).json.status, "expired", "не «нужен возврат»: деньги не списывались");
    assert.equal((await pay(fast)).json.status, "paid");

    const lone = await make(s2);
    await new Promise(r => setTimeout(r, 1600));
    assert.equal((await view(lone)).json.status, "expired");
    assert.equal((await pay(lone)).json.status, "paid", "место никто не занял: оплата после конца брони проходит");
    assert.equal((await view(lone)).json.tickets.length, 1);
  } finally {
    p.kill();
    fs.rmSync(data, { force: true });
    fs.rmSync(MEDIA + "-hold", { recursive: true, force: true });
  }
});