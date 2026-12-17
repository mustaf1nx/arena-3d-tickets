// Персональные данные покупателей: через RETENTION_DAYS после матча ФИО, телефон и почта стираются.
// Сами билеты, заказы и суммы остаются: они нужны для учёта и для журнала входа. Стереть можно и раньше, по запросу.

function erase(o, now = Date.now()) {
  o.name = "Удалено";
  o.phone = "";
  o.email = "";
  o.erasedAt = new Date(now).toISOString();
}

// возвращает число стёртых заказов
function sweep(orders, findMatch, days, now = Date.now()) {
  let n = 0;
  for (const o of orders) {
    if (o.erasedAt) continue;
    const m = findMatch(o.matchId);
    const start = new Date(m ? m.startsAt : o.createdAt).getTime();
    if (now - start > days * 864e5) { erase(o, now); n++; }
  }
  return n;
}

module.exports = { erase, sweep };
