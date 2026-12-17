// Оплата через Tarlan Payments (https://docs.tarlanpayments.kz) и тестовый режим, который повторяет их форму оплаты,
// подпись и callback. Режим: PAYMENT_PROVIDER=tarlan (нужны TARLAN_MERCHANT_ID, TARLAN_PROJECT_ID, TARLAN_SECRET),
// иначе тестовый: деньги не списываются, карта не нужна.
const crypto = require("crypto");

const API = (process.env.TARLAN_API_URL || "https://prapi.tarlanpayments.kz").replace(/\/+$/, "");
const LIVE = process.env.PAYMENT_PROVIDER === "tarlan";
const MERCHANT_ID = Number(process.env.TARLAN_MERCHANT_ID);
const PROJECT_ID = Number(process.env.TARLAN_PROJECT_ID);
const SECRET = LIVE ? process.env.TARLAN_SECRET || "" : crypto.randomBytes(24).toString("hex");   // в тестовом режиме подпись только внутри сервера

// Тестовая оплата — только вне боевого сервера (или при ALLOW_TEST_PAYMENTS=1): иначе любой получит билет бесплатно.
const PROD = !!process.env.RAILWAY_ENVIRONMENT || process.env.NODE_ENV === "production";
const TEST_ALLOWED = !PROD || process.env.ALLOW_TEST_PAYMENTS === "1";

const mode = () => (LIVE ? "tarlan" : "test");
const configured = () => (LIVE
  ? Number.isInteger(MERCHANT_ID) && MERCHANT_ID > 0 && Number.isInteger(PROJECT_ID) && PROJECT_ID > 0 && SECRET.length > 0
  : TEST_ALLOWED);
if (LIVE && !configured()) console.error("PAYMENT_PROVIDER=tarlan, но не заданы TARLAN_MERCHANT_ID, TARLAN_PROJECT_ID или TARLAN_SECRET: продажа недоступна");

// Подпись Tarlan: тело без additional_data и пустых строк, ключи по алфавиту, JSON -> base64, + секрет, SHA-256 (hex).
// Их сервер на Go: он экранирует < > & в строках. Проверяем оба вида записи, свои запросы составляем без этих символов.
const goEscape = s => s.replace(/[<>&\u2028\u2029]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
function signature(obj, secret = SECRET, go = false) {
  const clean = {};
  for (const k of Object.keys(obj).sort()) {
    if (k === "additional_data" || obj[k] === "" || obj[k] === undefined) continue;
    clean[k] = obj[k];
  }
  const json = go ? goEscape(JSON.stringify(clean)) : JSON.stringify(clean);
  return crypto.createHash("sha256").update(Buffer.from(json, "utf8").toString("base64") + secret, "utf8").digest("hex");
}
function sameHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function verifyCallback(body, authHeader) {
  if (!body || typeof body !== "object" || !configured()) return false;
  const got = String(authHeader || "").replace(/^Bearer\s+/i, "").trim().toLowerCase();
  return sameHex(got, signature(body)) || sameHex(got, signature(body, SECRET, true));
}

// Описание платежа латиницей и без & < >: так подпись совпадает при любой записи JSON на стороне платёжной системы.
const description = orderId => `FC Semey tickets ${orderId}`.slice(0, 50);

async function tarlan(method, pathname, payload) {
  const auth = "Bearer " + signature(payload);
  const url = API + pathname + (method === "GET" ? "?" + new URLSearchParams(Object.entries(payload).map(([k, v]) => [k, String(v)])) : "");
  const r = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: auth },
    body: method === "GET" ? undefined : JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  if (!j || j.status !== true) {
    const e = new Error((j && j.message) || `tarlan http ${r.status}`);
    e.code = j && j.status_code;
    throw e;
  }
  return j.result;
}

// Создаёт платёж и возвращает ссылку на форму оплаты. Ссылки возврата без «&», «?» не нужен: ключ заказа в пути.
async function createPayment({ order, base }) {
  if (!configured()) throw new Error("payment_not_configured");
  const back = `${base}/order/${order.id}/${order.accessKey}`;
  if (!LIVE) return `${base}/pay/test/${order.id}/${order.payment.token}`;
  const body = {
    amount: order.total,
    callback_url: `${base}/api/payments/tarlan/callback`,
    confirm_url: `${base}/api/payments/tarlan/confirm`,   // Tarlan спросит перед списанием: места ещё за этим заказом?
    description: description(order.id),
    failure_redirect_url: back,
    merchant_id: MERCHANT_ID,
    project_id: PROJECT_ID,
    project_order_id: order.id,
    project_reference_id: order.id,
    success_redirect_url: back,
    additional_data: { email: order.email, phone: order.phone },   // для фискального чека
  };
  const url = await tarlan("POST", "/transaction/api/v1/transaction/primal/pay-in", body);
  if (typeof url !== "string" || !/^https:\/\//.test(url)) throw new Error("tarlan: нет ссылки на оплату");
  return url;
}

// Статус платежа в Tarlan по номеру заказа: { code, transactionId, maskedPan, amount } или null, если платежа нет.
async function checkStatus(orderId) {
  if (!LIVE || !configured()) return null;
  try {
    const r = await tarlan("GET", "/transaction/api/v1/system/transaction/status",
      { merchant_id: MERCHANT_ID, project_id: PROJECT_ID, project_reference_id: orderId, type: "in" });
    return { code: r.transaction_status && r.transaction_status.code, transactionId: r.id, maskedPan: r.masked_pan, amount: r.amount, ips: r.ips };
  } catch (err) {
    if (err.code === 5103) return null;   // transaction not found
    throw err;
  }
}

// Тестовый режим: тело callback как у Tarlan, подписанное тем же способом. Сервер обрабатывает его тем же кодом.
function testCallback(order, result) {
  const now = new Date().toISOString();
  const body = {
    created_at: order.createdAt, finished_at: now,
    transaction_id: 900000 + Math.floor(Math.random() * 99999),
    acquirer_code: "test", project_id: 0, merchant_id: 0,
    project_reference_id: order.id, project_client_id: "", project_order_id: order.id,
    status_code: result === "success" ? "success" : "failed", type_code: "in",
    amount: order.total, base_amount: order.total, description: description(order.id),
    masked_pan: "4405-64XXXXXX-6150", ips: "VISA", issuer: "TEST BANK",
    user_email: order.email || "", user_phone: order.phone || "",
    bank_message: result === "success" ? "" : "Отказ в тестовом режиме",
    additional_data: {},
  };
  return { body, auth: "Bearer " + signature(body) };
}

module.exports = { mode, configured, createPayment, checkStatus, verifyCallback, testCallback, signature };
