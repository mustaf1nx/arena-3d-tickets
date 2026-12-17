(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const time = iso => new Date(iso).toLocaleTimeString("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", minute: "2-digit" });
  const when = iso => new Date(iso).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const video = $("video"), canvas = $("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  let stream = null, passed = 0, lastCode = "", lastAt = 0, busy = false;

  async function api(url, body) {
    const r = await fetch(url, body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" }
      : { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || "error"); e.status = r.status; throw e; }
    return j;
  }

  // из QR-ссылки берём код (ссылка бывает и заглавными буквами), из ручного ввода — сам код
  function extract(text) {
    const s = String(text || "").trim();
    const m = s.match(/\/t\/([A-Za-z0-9-]+)\/?$/i);
    return (m ? m[1] : s).replace(/[\s-]/g, "").toUpperCase();
  }

  // звук и вибрация: на шумном входе результат понятен, не глядя на экран
  let audio = null;
  function signal(kind) {
    if ($("vibroOn").checked && navigator.vibrate) navigator.vibrate(kind === "ok" ? 120 : [90, 60, 90, 60, 220]);
    if (!$("soundOn").checked) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const notes = kind === "ok" ? [[880, 0, 0.12], [1320, 0.13, 0.16]] : [[220, 0, 0.18], [180, 0.22, 0.3]];
      for (const [f, t0, len] of notes) {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = kind === "ok" ? "sine" : "square"; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, audio.currentTime + t0);
        g.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + t0 + len);
        o.connect(g).connect(audio.destination);
        o.start(audio.currentTime + t0); o.stop(audio.currentTime + t0 + len + 0.02);
      }
    } catch (_) { /* без звука */ }
  }

  const RESULTS = {
    ok: ["ok", "ПРОХОД РАЗРЕШЁН"],
    used: ["warn", "БИЛЕТ УЖЕ ИСПОЛЬЗОВАН"],
    wrong_match: ["bad", "БИЛЕТ НА ДРУГОЙ МАТЧ"],
    cancelled: ["bad", "БИЛЕТ НЕДЕЙСТВИТЕЛЕН: ЗАКАЗ ОТМЕНЁН"],
    invalid: ["bad", "НЕДЕЙСТВИТЕЛЬНЫЙ БИЛЕТ"],
    error: ["warn", "ОШИБКА, ПОВТОРИТЕ"],
  };

  // Экран результата на весь экран: цвет, значок и слово видны издалека. Проход закрывается сам,
  // остальное — по нажатию, чтобы валидатор точно увидел причину. Новая проверка заменяет экран.
  const verdict = $("verdict");
  const ICON = { ok: "M22 52 L42 72 L78 30", warn: "M50 20 V58 M50 74 V80", bad: "M28 28 L72 72 M72 28 L28 72" };
  const TIMED_MS = 2200;
  const SHORT = { ok: "прошёл", used: "повтор", wrong_match: "другой матч", cancelled: "отменён", invalid: "не найден", error: "ошибка" };
  const history = [];
  let hideTimer = 0;

  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  function placeTiles(p) {
    if (!p) return [];
    if (p.kind === "seat") return [["СЕКТОР", p.sector], ["РЯД", p.row], ["МЕСТО", p.seat]];
    if (p.kind === "vip") return [["ЛОЖА", p.box], p.seat ? ["МЕСТО", p.seat] : ["ГОСТЬ", `${p.guest}/${p.of}`]];
    return [];
  }

  // длинное слово не должно вылезать за экран: уменьшаем шрифт, пока заголовок не влезет по ширине
  function fitTitle() {
    const el = $("vTitle");
    el.style.fontSize = "";
    let px = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollWidth > el.clientWidth + 1 && px > 22) { px -= 2; el.style.fontSize = px + "px"; }
  }

  function paint(cls, title, sub, who, t, hint) {
    clearTimeout(hideTimer);
    verdict.className = "hidden";
    void verdict.offsetWidth;                  // перезапуск анимации при смене результата
    verdict.className = cls + " show" + (cls === "ok" ? " timed" : "");
    verdict.style.setProperty("--t", TIMED_MS + "ms");
    $("vPath").setAttribute("d", ICON[cls] || "");
    $("vCount").textContent = `Прошло: ${passed}`;
    $("vTime").textContent = time(new Date());
    $("vTitle").textContent = title;
    fitTitle();
    $("vSub").textContent = sub || "";
    $("vWho").textContent = who || "";
    $("vHint").textContent = hint || "Нажмите, чтобы закрыть";
    $("vTiles").replaceChildren(...placeTiles(t && t.place).map(([l, v]) => {
      const d = make("div", "v-tile"); d.append(make("small", null, l), make("b", null, String(v))); return d;
    }));
    if (cls === "ok") hideTimer = setTimeout(hideVerdict, TIMED_MS);
  }

  function hideVerdict() {
    if (verdict.classList.contains("wait")) return;   // пока идёт проверка, экран не прячем
    clearTimeout(hideTimer);
    verdict.className = "hidden";
  }
  verdict.addEventListener("click", hideVerdict);

  function addHistory(result, t, code, offline) {
    const [cls] = RESULTS[result] || RESULTS.error;
    history.unshift({ cls, result, off: !!offline, label: t ? t.label : "", who: t ? t.holder : "", code, at: new Date() });
    history.length = Math.min(history.length, 6);
    const box = $("history");
    box.replaceChildren();
    if (!history.length) { box.append(make("div", "h-empty", "Наведите камеру на QR-код билета")); return; }
    for (const h of history) {
      const row = make("div", "h-item " + h.cls);
      row.append(make("span", "r", (SHORT[h.result] || h.result) + (h.off ? " · офлайн" : "")), make("span", "l", h.label || h.code || "—"), make("span", "tm", time(h.at)));
      box.append(row);
    }
  }

  function show(result, t, note, code) {
    const [cls, title] = RESULTS[result] || RESULTS.error;
    signal(cls === "ok" ? "ok" : "bad");
    const lines = [];
    if (result === "used" && t && t.usedAt) lines.push(`Вход был в ${time(t.usedAt)}${t.usedBy ? ", " + t.usedBy : ""}${t.usedStaff ? " (" + t.usedStaff + ")" : ""}`);
    if (result === "wrong_match" && t && t.match) lines.push(`Билет на: ${t.match.title}, ${when(t.match.startsAt)}`);
    if (note) lines.push(note);
    const sub = result === "ok" ? ["Пропустите зрителя на место", note].filter(Boolean).join(" · ") : lines.join(" · ");
    const who = t ? [t.holder, t.orderId].filter(Boolean).join(" · ") : "";
    const hint = result === "ok" ? "Закроется само" : "Нажмите, чтобы закрыть";
    paint(cls, title, sub, who, t, hint);
    addHistory(result, t, code);
  }

  function showWait() {
    clearTimeout(hideTimer);
    verdict.className = "wait show";
    $("vPath").setAttribute("d", "M50 22 A28 28 0 1 1 22 50");
    $("vCount").textContent = `Прошло: ${passed}`;
    $("vTime").textContent = time(new Date());
    $("vTitle").textContent = "ПРОВЕРКА…";
    fitTitle();
    $("vSub").textContent = "";
    $("vWho").textContent = "";
    $("vTiles").replaceChildren();
  }

  // ---------- офлайн: список билетов матча на телефоне и очередь проходов, которые уйдут на сервер ----------
  const newId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
  const packKey = id => "fc_pack_" + id;
  function loadPack(id) { try { return JSON.parse(localStorage.getItem(packKey(id)) || "null"); } catch (_) { return null; } }
  function pendingList() { try { return JSON.parse(localStorage.getItem("fc_pending") || "[]"); } catch (_) { return []; } }
  function savePending(list) { localStorage.setItem("fc_pending", JSON.stringify(list)); updatePackInfo(); }
  function queuePending(item) { const l = pendingList(); l.push(item); savePending(l); }
  // список, скачанный до того, как прошли билеты офлайн, не должен вернуть их в «действует»
  function savePack(id, pack) {
    for (const p of pendingList()) {
      if (p.matchId !== id) continue;
      const t = pack.tickets.find(x => x.c === p.code);
      if (t && t.s === "valid") { t.s = "used"; t.u = p.at; t.b = p.gate; }
    }
    localStorage.setItem(packKey(id), JSON.stringify(pack));
  }
  function placeFromLabel(label) {
    let m = /^Сектор (\S+) · ряд (\d+) · место (\d+)$/.exec(label || "");
    if (m) return { kind: "seat", sector: m[1], row: +m[2], seat: +m[3] };
    m = /^(VIP \d) · место (\d+)$/.exec(label || "");
    if (m) return { kind: "vip", box: m[1], seat: +m[2] };
    m = /^(VIP \d) · ложа целиком · гость (\d+) из (\d+)$/.exec(label || "");
    if (m) return { kind: "vip", box: m[1], guest: +m[2], of: +m[3] };
    return { kind: "other" };
  }
  const NO_NET = "Нет связи: проверено по списку на телефоне. Сверим с сервером, когда появится интернет";

  function offlineCheck(code) {
    const mid = $("match").value, pack = loadPack(mid);
    const gate = $("gate").value.trim() || "вход";
    if (!pack) { show("error", null, "Нет связи, и список на телефоне не скачан. Введите код, когда появится интернет"); return; }
    const t = pack.tickets.find(x => x.c === code);
    if (!t) { show("invalid", null, "Билета нет в списке на телефоне. Если он куплен недавно, обновите список, когда будет связь"); return; }
    const view = { label: t.l, place: placeFromLabel(t.l), usedAt: t.u, usedBy: t.b, holder: "", orderId: "" };
    if (t.s === "cancelled") { show("cancelled", view, NO_NET); return; }
    if (t.s === "used") { show("used", view, NO_NET); return; }
    const at = new Date().toISOString();
    t.s = "used"; t.u = at; t.b = gate;
    localStorage.setItem(packKey(mid), JSON.stringify(pack));
    queuePending({ id: newId(), code, at, gate, matchId: mid, label: t.l });
    passed++; $("count").textContent = `Прошло: ${passed}`;
    show("ok", view, NO_NET);
  }

  let syncing = false;
  async function syncPending() {
    if (syncing || navigator.onLine === false) return;
    const all = pendingList();
    if (!all.length) return;
    const mid = all[0].matchId;
    const items = all.filter(x => x.matchId === mid).slice(0, 200);
    syncing = true;
    try {
      const r = await api("/api/staff/sync", { matchId: mid, scans: items.map(({ id, code, at, gate }) => ({ id, code, at, gate })) });
      const ids = new Set(items.map(x => x.id));
      savePending(pendingList().filter(x => !ids.has(x.id)));
      const conflicts = r.results.filter(x => x.result === "used" && ids.has(x.id));
      for (const c of conflicts) {
        const it = items.find(x => x.id === c.id);
        if (it) addHistory("used", { label: it.label, place: placeFromLabel(it.label), usedAt: c.usedAt, usedBy: c.usedBy }, it.code, true);
      }
      if (conflicts.length) $("packInfo").textContent = `Синхронизировано. Повторных проходов без связи: ${conflicts.length}. Они отмечены в списке проверок`;
      else updatePackInfo();
    } catch (e) {
      if (e.status === 401) showLogin("Сессия закончилась. Проходы сохранены на телефоне: войдите снова, и они уйдут на сервер");
    } finally {
      syncing = false;
    }
  }

  function updatePackInfo() {
    const mid = $("match") ? $("match").value : "";
    const pack = mid ? loadPack(mid) : null;
    const pend = pendingList().length;
    const info = pack ? `Список для входа без интернета: ${pack.tickets.length} билетов, скачан в ${time(pack.savedAt)}` : "Список для входа без интернета не скачан: скачайте его, пока есть связь";
    $("packInfo").textContent = info + (pend ? ` · ждут отправки проходов: ${pend}` : "");
  }

  async function downloadPack() {
    const mid = $("match").value;
    if (!mid) return;
    $("packInfo").textContent = "Скачиваем список…";
    try {
      const r = await api(`/api/staff/packs/${encodeURIComponent(mid)}`);
      savePack(mid, { matchId: mid, savedAt: new Date().toISOString(), tickets: r.tickets.map(t => ({ c: t.c, l: t.l, s: t.s, u: t.u, b: t.b })) });
    } catch (e) {
      if (e.status === 401) { showLogin("Сессия закончилась, войдите снова"); return; }
      $("packInfo").textContent = "Не удалось скачать список. Попробуем позже";
      return;
    }
    updatePackInfo();
  }
  function maybeDownloadPack() {
    const mid = $("match").value;
    const p = mid ? loadPack(mid) : null;
    if (navigator.onLine !== false && (!p || Date.now() - Date.parse(p.savedAt) > 30 * 60e3)) downloadPack();
    else updatePackInfo();
  }

  async function check(raw) {
    if (busy) return;
    const code = extract(raw);
    if (!code) return;
    busy = true;
    localStorage.setItem("fc_gate", $("gate").value.trim());
    showWait();
    try {
      if (navigator.onLine === false) throw new TypeError("offline");
      const r = await api("/api/staff/checkin", { code, matchId: $("match").value, gate: $("gate").value.trim() });
      if (r.result === "ok") { passed++; $("count").textContent = `Прошло: ${passed}`; }
      show(r.result, r.ticket, r.result === "invalid" ? "Проверьте код или попросите гостя открыть билет" : "", code);
    } catch (e) {
      if (e.status === 401) { clearTimeout(hideTimer); verdict.className = "hidden"; return showLogin("Сессия закончилась, войдите снова"); }
      // сети нет или она оборвалась: проверяем по списку на телефоне
      if (e instanceof TypeError) { offlineCheck(code); return; }
      show("error", null, e.status === 429 ? "Слишком много проверок подряд, подождите минуту" : "Сервер занят. Повторите проверку", code);
    } finally {
      busy = false;
    }
  }

  function onDecoded(text) {
    const code = extract(text);
    if (!code) return;
    if (code === lastCode && Date.now() - lastAt < 4000) return;
    lastCode = code; lastAt = Date.now();
    check(code);
  }

  // Батарея: камера и декодер — самая тяжёлая часть. Поэтому:
  // - кадры разбираем ~9 раз в секунду, а не 60;
  // - берём кадр меньшего размера и камеру просим 15 кадров в секунду;
  // - там, где есть встроенный распознаватель QR (Chrome на Android), он читает кадр сам, без нашего декодера;
  // - камера выключается сама, когда страница свёрнута или две минуты нет ни одного кода;
  // - пока камера работает, экран не гаснет (Wake Lock), иначе камера оборвётся на середине смены.
  const SCAN_EVERY_MS = 110, IDLE_OFF_MS = 120e3, FRAME_W = 640;
  let detector = null, loopTimer = 0, lastSeen = 0, wake = null;
  if ("BarcodeDetector" in window) {
    try { detector = new BarcodeDetector({ formats: ["qr_code"] }); } catch (_) { detector = null; }
  }

  async function decodeFrame() {
    if (detector) {
      const found = await detector.detect(video);
      return found.length ? found[0].rawValue : null;
    }
    if (!window.jsQR) return null;
    const k = Math.min(1, FRAME_W / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * k); canvas.height = Math.round(video.videoHeight * k);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const found = jsQR(img.data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" });
    return found && found.data ? found.data : null;
  }

  async function tick() {
    if (!stream) return;
    if (video.readyState >= video.HAVE_ENOUGH_DATA) {
      try {
        const text = await decodeFrame();
        if (text) { lastSeen = Date.now(); onDecoded(text); }
      } catch (_) { /* кадр не разобрался: попробуем следующий */ }
    }
    if (!stream) return;
    if (Date.now() - lastSeen > IDLE_OFF_MS) return stopCamera("Камера выключилась, чтобы не садить батарею. Нажмите «Включить камеру», когда будут гости");
    loopTimer = setTimeout(tick, SCAN_EVERY_MS);
  }

  async function keepAwake(on) {
    try {
      if (on && "wakeLock" in navigator) wake = await navigator.wakeLock.request("screen");
      else if (wake) { await wake.release(); wake = null; }
    } catch (_) { wake = null; }
  }

  function stopCamera(note) {
    clearTimeout(loopTimer);
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    video.classList.add("hidden"); video.srcObject = null;
    $("camBtn").textContent = "Включить камеру";
    $("camNote").textContent = note || "";
    keepAwake(false);
  }

  async function startCamera() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: FRAME_W }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 15 } },
        audio: false,
      });
    } catch (_) {
      $("camNote").textContent = "Камера недоступна: разрешите доступ в браузере или введите код вручную";
      return;
    }
    video.srcObject = stream;
    video.classList.remove("hidden");
    await video.play().catch(() => {});
    $("camBtn").textContent = "Выключить камеру";
    $("camNote").textContent = "";
    lastSeen = Date.now();
    keepAwake(true);
    tick();
  }

  function toggleCamera() {
    if (stream) return stopCamera("");
    return startCamera();
  }

  // свернули страницу или заблокировали телефон — камера выключается сразу, без этого она держит батарею
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && stream) stopCamera("Камера выключилась: страница была свёрнута. Включите её снова");
  });

  async function loadMatches() {
    const me = await api("/api/staff/me");
    $("staffName").textContent = me.staff ? me.staff.name : "";
    const sel = $("match");
    sel.replaceChildren();
    const now = Date.now();
    let pick = null;
    for (const m of me.matches) {
      const o = document.createElement("option");
      o.value = m.id;
      o.textContent = `${m.title} · ${when(m.startsAt)}${m.status !== "on_sale" ? " (продажа закрыта)" : ""}`;
      sel.append(o);
      if (!pick && new Date(m.startsAt).getTime() > now - 3 * 3600e3) pick = m.id;
    }
    if (pick) sel.value = pick;
  }

  function showLogin(msg) {
    $("scanBox").classList.add("hidden");
    $("loginBox").classList.remove("hidden");
    $("loginMsg").textContent = msg || "";
    $("login").value = localStorage.getItem("fc_login") || "";
    ($("login").value ? $("password") : $("login")).focus();
  }
  async function showScanner() {
    $("loginBox").classList.add("hidden");
    $("scanBox").classList.remove("hidden");
    $("gate").value = localStorage.getItem("fc_gate") || "";
    await loadMatches();
    maybeDownloadPack();
    syncPending();
  }
  $("match").addEventListener("change", maybeDownloadPack);
  $("packBtn").addEventListener("click", downloadPack);
  setInterval(() => { if (!document.hidden) syncPending(); }, 10e3);
  window.addEventListener("online", () => { syncPending(); maybeDownloadPack(); });

  $("loginBtn").addEventListener("click", async () => {
    $("loginMsg").textContent = "";
    const login = $("login").value.trim().toLowerCase();
    try {
      await api("/api/staff/login", { login, password: $("password").value });
      $("password").value = "";
      localStorage.setItem("fc_login", login);
      await showScanner();
    } catch (e) {
      $("loginMsg").textContent = e.status === 401 ? "Неверный логин или пароль" : e.status === 503 ? "Сканер не настроен на сервере" : e.status === 429 ? "Слишком много попыток, подождите 10 минут" : "Не удалось войти, попробуйте ещё раз";
    }
  });
  $("password").addEventListener("keydown", e => { if (e.key === "Enter") $("loginBtn").click(); });
  $("login").addEventListener("keydown", e => { if (e.key === "Enter") $("password").focus(); });
  $("logoutBtn").addEventListener("click", async () => {
    if (stream) stopCamera("");
    await api("/api/staff/logout", {}).catch(() => {});
    passed = 0; $("count").textContent = "";
    showLogin("Вы вышли");
  });
  $("camBtn").addEventListener("click", toggleCamera);
  $("manualBtn").addEventListener("click", () => { const v = $("manual").value; $("manual").value = ""; check(v); });
  $("manual").addEventListener("keydown", e => { if (e.key === "Enter") $("manualBtn").click(); });

  api("/api/staff/me").then(showScanner).catch(() => showLogin(""));
})();
