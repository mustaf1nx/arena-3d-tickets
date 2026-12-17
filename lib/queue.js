// Очередь ожидания на старте продажи: пускаем покупателей порциями, в порядке прихода.
// Пока очередь включена, оформить заказ может только тот, кого уже пустили. Очередь живёт в памяти процесса:
// при перезапуске сервера все начинают заново (поэтому сервис держим в одной копии).
const ADMIT_MS = 15 * 60e3;     // сколько времени есть на оформление после допуска
const STALE_MS = 5 * 60e3;      // если страница очереди не опрашивалась 5 минут, место уходит (телефон мог уйти в фон)

const lines = new Map();        // matchId -> { waiting: Map(sess -> lastPoll), admitted: Map(sess -> until), credit, last }

function lineOf(matchId, now) {
  let l = lines.get(matchId);
  if (!l) lines.set(matchId, l = { waiting: new Map(), admitted: new Map(), credit: 0, last: now });
  return l;
}

function join(matchId, sess, now = Date.now()) {
  const l = lineOf(matchId, now);
  const until = l.admitted.get(sess);
  if (until && until > now) return;
  l.waiting.set(sess, now);   // Map сохраняет порядок прихода; повторный опрос не сбивает место
}

function isAdmitted(matchId, sess, now = Date.now()) {
  const l = lines.get(matchId);
  const until = l && l.admitted.get(sess);
  return !!until && until > now;
}

function status(matchId, sess, now = Date.now()) {
  join(matchId, sess, now);
  const l = lineOf(matchId, now);
  const until = l.admitted.get(sess);
  if (until && until > now) return { admitted: true, admittedUntil: new Date(until).toISOString(), position: 0, ahead: 0, total: l.waiting.size };
  let pos = 0, i = 0;
  for (const k of l.waiting.keys()) { i++; if (k === sess) { pos = i; break; } }
  return { admitted: false, position: pos, ahead: Math.max(0, pos - 1), total: l.waiting.size };
}

// раз в секунду: сколько человек пускаем по настройке perMinute
function tick(matches, now = Date.now()) {
  for (const m of matches) {
    if (!m.queue || !m.queue.enabled) continue;
    const l = lineOf(m.id, now);
    const elapsed = Math.min(5, Math.max(0, (now - l.last) / 1000));
    l.last = now;
    l.credit += (m.queue.perMinute / 60) * elapsed;
    for (const [k, t] of l.waiting) if (now - t > STALE_MS) l.waiting.delete(k);
    for (const [k, t] of l.admitted) if (t <= now) l.admitted.delete(k);
    while (l.credit >= 1 && l.waiting.size) {
      const first = l.waiting.keys().next().value;
      l.waiting.delete(first);
      l.admitted.set(first, now + ADMIT_MS);
      l.credit -= 1;
    }
    if (!l.waiting.size) l.credit = Math.min(l.credit, 1);
  }
}

module.exports = { join, status, isAdmitted, tick, ADMIT_MS, STALE_MS };
