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
    env: { ...process.env, PORT: String(PORT), DATA_FILE: DATA, MEDIA_DIR: MEDIA, ORDER_RATE_LIMIT: "1000", ADMIN_PASSWORD: "pw-for-tests", STAFF_PASSWORD: "staff-pw-tests", SESSION_SECRET: "test-secret", DATABASE_URL: "", SMTP_URL: "" },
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
const order = (seats, extra = {}) => call("POST", `/api/matches/${matchId}/orders`, { seats, name: "Иван Петров", phone: "+7 777 123 45 67", ...extra }, { cookie: false });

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

const orderVip = (vip, seats = []) => call("POST", `/api/matches/${matchId}/orders`, { seats, vip, name: "Иван Петров", phone: "+7 777 123 45 67" }, { cookie: false });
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

test("билеты: на каждое место свой билет, страница и QR открываются без входа", async () => {
  const r = await order(await freshSeats(2));
  assert.equal(r.status, 201);
  assert.equal(r.json.tickets.length, 2);
  ticketOrder = { orderId: r.json.orderId, tickets: r.json.tickets };
  const [a] = r.json.tickets;
  assert.match(a.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/);
  assert.ok(a.url.endsWith(`/t/${a.code}`));
  assert.match(a.label, /^Сектор .+ · ряд \d+ · место \d+$/);
  const info = await call("GET", `/api/tickets/${a.code}`, null, { cookie: false });
  assert.equal(info.status, 200);
  assert.equal(info.json.status, "valid");
  assert.equal(info.json.match.id, matchId);
  assert.equal(info.json.holder, "Иван Петров");
  assert.equal(info.json.phone, undefined, "телефон покупателя не отдаётся");
  const qr = await call("GET", `/api/tickets/${a.code}/qr.png`, null, { cookie: false });
  assert.equal(qr.status, 200);
  assert.match(qr.headers.get("content-type"), /image\/png/);
  const page = await call("GET", `/t/${a.code}`, null, { cookie: false });
  assert.equal(page.status, 200);
  assert.match(page.text, /Печать билета/);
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
  const o = await order(await freshSeats(1));
  assert.equal(o.status, 201);
  const code = o.json.tickets[0].code;
  assert.equal((await call("POST", `/api/admin/orders/${o.json.orderId}/cancel`, {})).status, 200);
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

test("письмо с билетами: без SMTP статус «skipped», ссылки всё равно выданы", async () => {
  const o = await order(await freshSeats(1), { email: "buyer@example.com" });
  assert.equal(o.status, 201);
  assert.equal(o.json.emailTo, "buyer@example.com");
  await new Promise(r => setTimeout(r, 200));
  const mine = (await call("GET", `/api/admin/orders?matchId=${matchId}`)).json.orders.find(x => x.id === o.json.orderId);
  assert.equal(mine.delivery.email, "skipped");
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
