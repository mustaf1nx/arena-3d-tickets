const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const pow = require("../public/pow.js");
const ANTI = require("../lib/antibot");
const QUEUE = require("../lib/queue");
const OFF = require("../lib/offline");
const RET = require("../lib/retention");

test("SHA-256 в браузере совпадает с эталоном на разных длинах (граничные 55, 56, 63, 64 байт)", () => {
  for (const n of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 300]) {
    const s = Buffer.alloc(n, "a".charCodeAt(0) + (n % 20));
    const ours = Buffer.from(pow.sha256(new Uint8Array(s))).toString("hex");
    assert.equal(ours, crypto.createHash("sha256").update(s).digest("hex"), `длина ${n}`);
  }
  const rnd = crypto.randomBytes(777);
  assert.equal(Buffer.from(pow.sha256(new Uint8Array(rnd))).toString("hex"), crypto.createHash("sha256").update(rnd).digest("hex"));
});

test("решение задачи проходит проверку сервера и не проходит второй раз", () => {
  const ch = ANTI.newChallenge(12);
  const nonce = pow.solve(ch.prefix, 12);
  assert.ok(ANTI.checkPow(ch.id, nonce), "решение принято");
  assert.equal(ANTI.checkPow(ch.id, nonce), false, "вызов одноразовый");
  assert.equal(ANTI.checkPow("нет-такого", nonce), false);
  const old = ANTI.newChallenge(12, Date.now() - 10 * 60e3);
  assert.equal(ANTI.checkPow(old.id, pow.solve(old.prefix, 12), Date.now()), false, "просроченный вызов не работает");
  const c2 = ANTI.newChallenge(16);
  assert.equal(ANTI.checkPow(c2.id, "0"), false, "случайное число не подходит");
});

test("лимит активных броней: по сессии, телефону и почте; лимит мест на покупателя", () => {
  const now = Date.now();
  const hold = (over = {}) => ({ matchId: "m1", status: "pending", sessHash: "s1", phone: "+7 700 111 22 33", email: "a@x.kz", seats: [1], vip: [],
    payment: { expiresAt: new Date(now + 60e3).toISOString() }, ...over });
  const base = { matchId: "m1", sessHash: "s9", phone: "+7 700 999 99 99", email: "new@x.kz", seats: 1, now };
  assert.equal(ANTI.buyerLimitError({ orders: [], ...base }), null);
  const twoByPhone = [hold({ sessHash: "a" }), hold({ sessHash: "b" })];
  assert.equal(ANTI.buyerLimitError({ orders: twoByPhone, ...base, phone: "8 700 111 22 33" }), "too_many_holds", "телефон в другом формате тот же");
  const twoByEmail = [hold({ phone: "+7 700 000 00 01", sessHash: "a" }), hold({ phone: "+7 700 000 00 02", sessHash: "b" })];
  assert.equal(ANTI.buyerLimitError({ orders: twoByEmail, ...base, email: "A@X.KZ" }), "too_many_holds", "почта без учёта регистра");
  const threeBySession = [1, 2, 3].map(i => hold({ phone: `+7 700 000 00 0${i}`, email: `m${i}@x.kz`, sessHash: "s9" }));
  assert.equal(ANTI.buyerLimitError({ orders: threeBySession, ...base }), "too_many_holds");
  const expired = [hold({ payment: { expiresAt: new Date(now - 1000).toISOString() } }), hold({ sessHash: "b", payment: { expiresAt: new Date(now - 1000).toISOString() } })];
  assert.equal(ANTI.buyerLimitError({ orders: expired, ...base, phone: "+7 700 111 22 33" }), null, "истёкшие брони не считаются");
  const paid = [{ matchId: "m1", status: "paid", phone: "+7 700 555 55 55", seats: new Array(10).fill(0), vip: [] }];
  assert.equal(ANTI.buyerLimitError({ orders: paid, ...base, phone: "+7 700 555 55 55", seats: 3 }), "buyer_limit", "больше 12 мест на покупателя");
  assert.equal(ANTI.buyerLimitError({ orders: paid, ...base, phone: "+7 700 555 55 55", seats: 2 }), null);
});

test("cookie сессии: новая сессия выдаётся, существующая сохраняется, в базе только хеш", () => {
  const sent = [];
  const res = { append: (k, v) => sent.push(v) };
  const h1 = ANTI.ensureSession({ headers: {} }, res);
  assert.match(sent[0], /^fc_sess=[a-f0-9]{32}; HttpOnly; SameSite=Lax/);
  const id = sent[0].split(";")[0].split("=")[1];
  assert.notEqual(h1, id, "в базе не сырой id");
  assert.equal(ANTI.ensureSession({ headers: { cookie: "fc_sess=" + id } }, res), h1, "тот же покупатель — та же сессия");
  assert.equal(sent.length, 1, "повторно cookie не выдаём");
});

test("очередь: порядок прихода, порции в минуту, допуск на 15 минут, уход при молчании", () => {
  const m = { id: "q1", queue: { enabled: true, perMinute: 60 } };   // 1 человек в секунду
  let t = 1e12;
  for (const s of ["a", "b", "c"]) QUEUE.join(m.id, s, t);
  assert.equal(QUEUE.status(m.id, "b", t).position, 2);
  assert.equal(QUEUE.status(m.id, "a", t).position, 1);
  QUEUE.tick([m], t + 1000);
  assert.equal(QUEUE.isAdmitted(m.id, "a", t + 1000), true, "первый пущен");
  assert.equal(QUEUE.isAdmitted(m.id, "b", t + 1000), false, "второй ещё ждёт");
  QUEUE.tick([m], t + 2000);
  assert.equal(QUEUE.isAdmitted(m.id, "b", t + 2000), true);
  const st = QUEUE.status(m.id, "a", t + 2000);
  assert.equal(st.admitted, true);
  assert.equal(QUEUE.isAdmitted(m.id, "a", t + QUEUE.ADMIT_MS + 3000), false, "допуск истекает");
  // кто перестал обновлять страницу, теряет место
  const m2 = { id: "q2", queue: { enabled: true, perMinute: 60 } };
  QUEUE.join(m2.id, "x", t); QUEUE.join(m2.id, "y", t + 100);
  QUEUE.tick([m2], t + QUEUE.STALE_MS + 5000);
  assert.equal(QUEUE.status(m2.id, "y", t + QUEUE.STALE_MS + 5000).position, 1, "x ушёл, y первый");
  const m3 = { id: "q3", queue: { enabled: false, perMinute: 60 } };
  QUEUE.join(m3.id, "z", t);
  QUEUE.tick([m3], t + 5000);
  assert.equal(QUEUE.isAdmitted(m3.id, "z", t + 5000), false, "выключенная очередь никого не пускает — но и не нужна");
});

test("офлайн-список: только код, место и статус, без ФИО, телефона и почты", () => {
  const orders = [
    { id: "FC-1", matchId: "m", status: "paid", name: "Иван", phone: "+7 700", email: "i@x", tickets: [{ code: "AAAAAAAAAAAAAAAA", label: "Сектор A1 · ряд 1 · место 1", usedAt: null }] },
    { id: "FC-2", matchId: "m", status: "paid", name: "Петр", phone: "+7 701", email: "p@x", tickets: [{ code: "BBBBBBBBBBBBBBBB", label: "Сектор A1 · ряд 1 · место 2", usedAt: "2026-12-21T13:00:00Z", usedBy: "Вход 1" }] },
    { id: "FC-3", matchId: "m", status: "cancelled", name: "Анна", phone: "+7 702", email: "a@x", tickets: [{ code: "CCCCCCCCCCCCCCCC", label: "Сектор A1 · ряд 1 · место 3" }] },
    { id: "FC-4", matchId: "other", status: "paid", tickets: [{ code: "DDDDDDDDDDDDDDDD", label: "x" }] },
  ];
  const p = OFF.buildPack(orders, "m", Date.parse("2026-12-21T12:00:00Z"));
  assert.equal(p.count, 3);
  assert.deepEqual(p.tickets.map(t => t.s), ["valid", "used", "cancelled"]);
  const json = JSON.stringify(p);
  assert.ok(!/Иван|Петр|Анна|\+7|@/.test(json), "в списке нет персональных данных");
  assert.equal(p.tickets[1].b, "Вход 1");
});

test("время из офлайн-журнала: будущее и старше суток заменяем текущим временем", () => {
  const now = Date.parse("2026-12-21T12:00:00Z");
  assert.equal(OFF.clampAt("2026-12-21T11:30:00Z", now), "2026-12-21T11:30:00.000Z");
  assert.equal(OFF.clampAt("2026-12-22T12:00:00Z", now), new Date(now).toISOString());
  assert.equal(OFF.clampAt("2026-12-19T12:00:00Z", now), new Date(now).toISOString());
  assert.equal(OFF.clampAt("мусор", now), new Date(now).toISOString());
});

test("персональные данные стираются по сроку после матча, билеты и суммы остаются", () => {
  const day = 864e5, now = Date.parse("2026-12-21T12:00:00Z");
  const match = { id: "m", startsAt: "2026-06-01T12:00:00Z" };
  const orders = [
    { id: "old", matchId: "m", name: "Иван", phone: "+7 700", email: "i@x", total: 1000, tickets: [{ code: "A" }] },
    { id: "new", matchId: "m", name: "Петр", phone: "+7 701", email: "p@x", total: 1000, tickets: [] },
  ];
  const n = RET.sweep(orders, id => (id === "m" ? match : null), 90, now);
  assert.equal(n, 2, "матч был давно — стираем оба");
  assert.equal(orders[0].name, "Удалено");
  assert.equal(orders[0].phone, "");
  assert.equal(orders[0].total, 1000, "сумма осталась");
  assert.equal(orders[0].tickets.length, 1, "билеты остались");
  assert.equal(RET.sweep(orders, () => match, 90, now), 0, "повторно не трогаем");
  const fresh = [{ id: "f", matchId: "m", name: "Ж", phone: "1", email: "e@x", tickets: [] }];
  assert.equal(RET.sweep(fresh, () => ({ startsAt: new Date(now - day).toISOString() }), 90, now), 0, "матч недавно — ничего");
  assert.equal(fresh[0].name, "Ж");
});
