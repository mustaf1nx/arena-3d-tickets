// Хранилище состояния: PostgreSQL (если задан DATABASE_URL), иначе JSON-файл для локальной разработки.
// Всё состояние (матчи, заказы) лежит одним JSON-документом; запись идёт строго по очереди.
const fs = require("fs");
const path = require("path");

const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "..", "data", "db.json");
let pool = null;
let chain = Promise.resolve();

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
    const r = await pool.query("select data from app_state where id = 1");
    return r.rows[0] ? r.rows[0].data : null;
  }
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (_) {
    return null;
  }
}

function write(json) {
  if (pool) {
    return pool.query(
      "insert into app_state (id, data, updated_at) values (1, $1::jsonb, now()) on conflict (id) do update set data = excluded.data, updated_at = now()",
      [json]);
  }
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, json);
  fs.renameSync(tmp, DATA_FILE);
  return Promise.resolve();
}

// Снимок состояния делается сразу, запись идёт в очереди; промис завершается, когда запись на диске/в базе.
function save(state) {
  const json = JSON.stringify(state);
  const p = chain.then(() => write(json));
  chain = p.catch(err => { console.error("save failed:", err.message); });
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

module.exports = { load, save, putMedia, getMedia, deleteMedia, listMedia, MEDIA_RE, mode: () => (process.env.DATABASE_URL ? "postgres" : "file") };
