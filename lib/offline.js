// Офлайн-проверка на входе: телефон валидатора заранее скачивает список билетов матча и проверяет по нему,
// даже если интернета в зале нет. В списке только код, место и статус: ни ФИО, ни телефона, ни почты.
// Сверка с сервером происходит потом: отправленные проходы записываются в журнал с временем, которое было на телефоне.

function buildPack(orders, matchId, now = Date.now()) {
  const tickets = [];
  for (const o of orders) {
    if (o.matchId !== matchId) continue;
    for (const tk of o.tickets || []) {
      const status = o.status !== "paid" ? "cancelled" : tk.usedAt ? "used" : "valid";
      tickets.push({ c: tk.code, l: tk.label, s: status, u: tk.usedAt || null, b: tk.usedBy || null });
    }
  }
  return { matchId, generatedAt: new Date(now).toISOString(), count: tickets.length, tickets };
}

// Разбор записи из очереди синхронизации: время не из будущего и не старше суток
function clampAt(at, now = Date.now()) {
  const t = new Date(at).getTime();
  if (!Number.isFinite(t)) return new Date(now).toISOString();
  if (t > now + 5 * 60e3 || t < now - 24 * 3600e3) return new Date(now).toISOString();
  return new Date(t).toISOString();
}

module.exports = { buildPack, clampAt };
