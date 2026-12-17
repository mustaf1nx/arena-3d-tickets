// Логика PostgreSQL-хранилища проверяется на поддельном клиенте: какие строки пишутся при сохранении.
// Настоящую базу здесь не поднимаем: её проверка идёт после выкладки (см. README).
const test = require("node:test");
const assert = require("node:assert/strict");

function fakeDb(legacy) {
  const log = [];
  const rows = { app_state: legacy ? { data: legacy } : null, orders: [], scans: [], backups: 0 };
  const run = async (sql, params = []) => {
    log.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
    if (/^select data from app_state/.test(sql)) return { rows: rows.app_state ? [rows.app_state] : [] };
    if (/^select id, data from orders/.test(sql)) return { rows: rows.orders };
    if (/^select data from scans/.test(sql)) return { rows: rows.scans };
    if (/insert into app_state_backup/.test(sql)) { rows.backups++; return { rows: [] }; }
    if (/^insert into scans/.test(sql)) { rows.scans.push({ data: JSON.parse(params[2]) }); return { rows: [] }; }
    if (/^insert into orders/.test(sql)) return { rows: [] };
    if (/^insert into app_state/.test(sql)) return { rows: [] };
    if (/^delete from orders/.test(sql)) return { rows: [] };
    return { rows: [] };
  };
  class Pool {
    constructor() { this.connections = 0; }
    query(sql, params) { return run(sql, params); }
    async connect() { this.connections++; return { query: run, release() {} }; }
  }
  return { Pool, log, rows };
}

test("PostgreSQL: перенос старого документа с резервной копией, потом пишутся только изменившиеся заказы", async () => {
  const o1 = { id: "FC-1", matchId: "m", status: "paid", name: "Иван", tickets: [] };
  const o2 = { id: "FC-2", matchId: "m", status: "pending", name: "Петр", tickets: [] };
  const legacy = { matches: [{ id: "m", title: "Матч" }], orders: [o1, o2], scans: [{ at: "2026-12-21T12:00:00Z", result: "ok", code: "A" }], validators: [], visit: {}, boards: { slides: [] }, ticketSecret: "x" };
  const db = fakeDb(legacy);
  const pgPath = require.resolve("pg");
  require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true, exports: { Pool: db.Pool } };
  process.env.DATABASE_URL = "postgres://fake/test";
  delete require.cache[require.resolve("../lib/store")];
  const store = require("../lib/store");
  const state = await store.load();
  delete process.env.DATABASE_URL;
  assert.equal(state.orders.length, 2, "заказы из старого документа на месте");
  assert.equal(state.scans.length, 1, "журнал из старого документа на месте");
  assert.equal(db.rows.backups, 1, "копия старого документа сохранена до переноса");
  assert.ok(db.log.some(x => /insert into scans/.test(x.sql)), "журнал перенесён в таблицу scans");

  db.log.length = 0;
  await store.save(state);
  const upserts = db.log.filter(x => /^insert into orders/.test(x.sql));
  assert.equal(upserts.length, 2, "при первом сохранении оба заказа переходят в таблицу");
  const appState = db.log.find(x => /^insert into app_state/.test(x.sql));
  assert.ok(appState, "остальное состояние сохраняется");
  assert.ok(!JSON.parse(appState.params[0]).orders, "в общем документе заказов больше нет");
  assert.ok(!JSON.parse(appState.params[0]).scans, "и журнала тоже");

  db.log.length = 0;
  state.orders[0].status = "cancelled";
  await store.save(state);
  const second = db.log.filter(x => /^insert into orders/.test(x.sql));
  assert.equal(second.length, 1, "изменился один заказ — записан один");
  assert.equal(second[0].params[0], "FC-1");

  db.log.length = 0;
  state.orders.splice(1, 1);
  await store.save(state);
  const del = db.log.filter(x => /^delete from orders/.test(x.sql));
  assert.equal(del.length, 1, "удалённый заказ убирается из таблицы");
  assert.equal(del[0].params[0], "FC-2");

  db.log.length = 0;
  await store.save(state);
  assert.equal(db.log.filter(x => /^insert into orders/.test(x.sql)).length, 0, "без изменений заказы не пишутся");
});
