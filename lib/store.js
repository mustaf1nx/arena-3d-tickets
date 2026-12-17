// Хранилище состояния.
// PostgreSQL (DATABASE_URL): настройки матчей и прочее — в app_state; заказы — отдельными строками в orders
// (пишутся только изменившиеся), журнал проверок — в scans (только добавляется). Раньше всё писалось одним документом.
// Старый формат переносится при первом запуске; копия старого документа сохраняется в app_state_backup.
// Без DATABASE_URL — один JSON-файл (для локальной разработки и тестов).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "..", "data", "db.json");
let pool = null;
let chain = Promise.resolve();
const savedOrders = new Map();   // id -> канонический JSON заказа, как он лежит в базе

// JSON с отсортированными ключами: одинаковые объекты дают одинаковую строку
const canon = v => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x)
  ? Object.keys(x).sort().reduce((o, kk) => { o[kk] = x[kk]; return o; }, {}) : x));

function sslFor(url) {
  if (process.env.PGSSL === "disable") return false;
  try {
    const host = new URL(url).hostname;
    if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".railway.internal")) return false;
  } catch (_) { /* ignore */ }
  return { rejectUnauthorized: false };
}

async function load() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: sslFor(process.env.DATABASE_URL), max: 4 });
    await pool.query("create table if not exists app_state (id int primary key, data jsonb not null, updated_at timestamptz not null default now())");
    await pool.query("create table if not exists media (id text primary key, mime text not null, data bytea not null, created_at timestamptz not null default now())");
    await pool.query("create table if not exists orders (id text primary key, match_id text not null, data jsonb not null, updated_at timestamptz not null default now())");
    await pool.query("create index if not exists orders_match on orders (match_id)");
    await pool.query("create table if not exists scans (id text primary key, at timestamptz not null, data jsonb not null)");
    await pool.query("create table if not exists app_state_backup (id bigserial primary key, taken_at timestamptz not null default now(), data jsonb not null)");

    const r = await pool.query("select data from app_state where id = 1");
    const base = r.rows[0] ? r.rows[0].data : null;
    if (!base) return null;

    // старый формат: заказы и журнал лежали внутри общего документа. Копию сохраняем один раз до переноса.
    if (Array.isArray(base.orders) || Array.isArray(base.scans)) {
      await pool.query("insert into app_state_backup (data) select data from app_state where id = 1 and not exists (select 1 from app_state_backup)");
    }
    const orderRows = (await pool.query("select id, data from orders")).rows;
    let orders;
    if (orderRows.length) {
      orders = orderRows.map(x => x.data);
      for (const o of orders) savedOrders.set(o.id, canon(o));
    } else {
      orders = Array.isArray(base.orders) ? base.orders : [];   // первый сохранение перенесёт их в таблицу
    }

    let scans;
    const scanRows = (await pool.query("select data from scans order by at desc limit 5000")).rows;
    if (scanRows.length) scans = scanRows.map(x => x.data).reverse();
    else {
      scans = Array.isArray(base.scans) ? base.scans.slice(-5000) : [];
      for (const s of Array.isArray(base.scans) ? base.scans : []) {
        await pool.query("insert into scans (id, at, data) values ($1, $2, $3::jsonb) on conflict (id) do nothing",
          [crypto.randomUUID(), s.at || new Date().toISOString(), JSON.stringify(s)]);
      }
    }

    const rest = { ...base };
    delete rest.orders; delete rest.scans;
    return { ...rest, orders, scans };
  }
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (_) {
    return null;
  }
}

// Запись идёт по очереди. Снимок берётся, когда запись начинается, а не когда её попросили:
// так каждая запись пишет только то, что ещё не сохранено, и заказы не дублируются в очереди.
// Если запись уже ждёт своей очереди, новая не ставится: она возьмёт самое свежее состояние.
// Промис завершается, когда запись, включающая эти изменения, сохранена.
let waiting = null;
function save(state) {
  if (waiting) return waiting;
  const p = chain.then(() => {
    waiting = null;
    return pool ? writePg(snapshotPg(state)) : writeFile(JSON.stringify(state));
  });
  waiting = p;
  chain = p.catch(err => { console.error("save failed:", err.message); });
  return p;
}

function snapshotPg(state) {
  const rest = { ...state };
  delete rest.orders; delete rest.scans;
  const keep = new Set(), upserts = [];
  for (const o of state.orders) {
    const json = canon(o);
    keep.add(o.id);
    if (savedOrders.get(o.id) !== json) upserts.push({ id: o.id, matchId: o.matchId, json });
  }
  const deletes = [...savedOrders.keys()].filter(id => !keep.has(id));
  return { restJson: JSON.stringify(rest), upserts, deletes };
}

async function writePg(snap) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("insert into app_state (id, data, updated_at) values (1, $1::jsonb, now()) on conflict (id) do update set data = excluded.data, updated_at = now()", [snap.restJson]);
    for (const u of snap.upserts) {
      await c.query("insert into orders (id, match_id, data, updated_at) values ($1, $2, $3::jsonb, now()) on conflict (id) do update set match_id = excluded.match_id, data = excluded.data, updated_at = now()", [u.id, u.matchId, u.json]);
    }
    for (const id of snap.deletes) await c.query("delete from orders where id = $1", [id]);
    await c.query("commit");
  } catch (err) {
    await c.query("rollback").catch(() => {});
    throw err;
  } finally {
    c.release();
  }
  for (const u of snap.upserts) savedOrders.set(u.id, u.json);
  for (const id of snap.deletes) savedOrders.delete(id);
}

function writeFile(json) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, json);
  fs.renameSync(tmp, DATA_FILE);
  return Promise.resolve();
}

// запись проверки на вход: в базе добавляется строка, в файловом режиме журнал уходит вместе с состоянием
function appendScan(entry) {
  if (!pool) return Promise.resolve();
  const p = chain.then(() => pool.query("insert into scans (id, at, data) values ($1, $2, $3::jsonb) on conflict (id) do nothing",
    [crypto.randomUUID(), entry.at, JSON.stringify(entry)]));
  chain = p.catch(err => { console.error("scan save failed:", err.message); });
  return p;
}

// ---------- картинки (борты, логотипы): в PostgreSQL или в папке data/media ----------
const MEDIA_DIR = process.env.MEDIA_DIR || path.join(__dirname, "..", "data", "media");
const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const MEDIA_RE = /^[a-f0-9]{16}\.(png|jpg|webp)$/;

async function putMedia(id, mime, buf) {
  if (!MEDIA_RE.test(id)) throw new Error("bad media id");
  if (pool) { await pool.query("insert into media (id, mime, data) values ($1, $2, $3)", [id, mime, buf]); return; }
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  fs.writeFileSync(path.join(MEDIA_DIR, id), buf);
}
async function getMedia(id) {
  if (!MEDIA_RE.test(id)) return null;
  if (pool) {
    const r = await pool.query("select mime, data from media where id = $1", [id]);
    return r.rows[0] ? { mime: r.rows[0].mime, data: r.rows[0].data } : null;
  }
  try { return { mime: MIME[id.split(".").pop()], data: fs.readFileSync(path.join(MEDIA_DIR, id)) }; } catch (_) { return null; }
}
async function deleteMedia(id) {
  if (!MEDIA_RE.test(id)) return;
  if (pool) { await pool.query("delete from media where id = $1", [id]); return; }
  try { fs.unlinkSync(path.join(MEDIA_DIR, id)); } catch (_) { /* уже удалён */ }
}
async function listMedia() {
  if (pool) {
    const r = await pool.query("select id, created_at from media");
    return r.rows.map(x => ({ id: x.id, createdAt: new Date(x.created_at).getTime() }));
  }
  try {
    return fs.readdirSync(MEDIA_DIR).filter(f => MEDIA_RE.test(f)).map(f => ({ id: f, createdAt: fs.statSync(path.join(MEDIA_DIR, f)).mtimeMs }));
  } catch (_) { return []; }
}

module.exports = { load, save, appendScan, putMedia, getMedia, deleteMedia, listMedia, MEDIA_RE, mode: () => (process.env.DATABASE_URL ? "postgres" : "file") };
