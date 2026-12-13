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

module.exports = { load, save, mode: () => (process.env.DATABASE_URL ? "postgres" : "file") };
