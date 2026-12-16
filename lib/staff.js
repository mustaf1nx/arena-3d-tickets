// Учётные записи валидаторов (проверка билетов на входе). Пароль хранится только как хеш scrypt,
// сам пароль создаёт сервер и показывает администратору один раз.
const crypto = require("crypto");

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";   // без 0, o, 1, l, i: легко продиктовать
const LOGIN_RE = /^[a-z0-9._-]{3,32}$/;

function newPassword(len = 10) {
  const buf = crypto.randomBytes(len);
  return Array.from(buf, b => ALPHABET[b % ALPHABET.length]).join("");
}
function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return { salt, hash: crypto.scryptSync(password, salt, 32).toString("hex") };
}
function checkPassword(v, password) {
  if (!v || typeof password !== "string" || !password || password.length > 200) return false;
  const got = crypto.scryptSync(password, v.salt, 32), want = Buffer.from(v.hash, "hex");
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

// Проверка данных из админки: имя и логин. Возвращает { errors, name, login }.
function cleanValidator(input, others) {
  const errors = [];
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 60) : "";
  const login = typeof input.login === "string" ? input.login.trim().toLowerCase() : "";
  if (name.length < 2) errors.push("Укажите имя валидатора");
  if (!LOGIN_RE.test(login)) errors.push("Логин: 3–32 символа, латиница, цифры, точка, дефис или подчёркивание");
  else if (others.some(v => v.login === login)) errors.push("Такой логин уже есть");
  return { errors, name, login };
}

const publicValidator = v => ({ id: v.id, name: v.name, login: v.login, active: v.active, createdAt: v.createdAt, lastLoginAt: v.lastLoginAt || null });

module.exports = { newPassword, hashPassword, checkPassword, cleanValidator, publicValidator, LOGIN_RE };
