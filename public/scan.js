(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const time = iso => new Date(iso).toLocaleTimeString("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", minute: "2-digit" });
  const when = iso => new Date(iso).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const video = $("video"), canvas = $("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  let stream = null, raf = 0, passed = 0, lastCode = "", lastAt = 0, busy = false;

  async function api(url, body) {
    const r = await fetch(url, body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" }
      : { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || "error"); e.status = r.status; throw e; }
    return j;
  }

  // из QR-ссылки берём код, из ручного ввода — сам код
  function extract(text) {
    const s = String(text || "").trim();
    const m = s.match(/\/t\/([A-Za-z0-9-]+)\/?$/);
    return (m ? m[1] : s).replace(/[\s-]/g, "").toUpperCase();
  }

  const RESULTS = {
    ok: ["ok", "ПРОХОД РАЗРЕШЁН"],
    used: ["warn", "БИЛЕТ УЖЕ ИСПОЛЬЗОВАН"],
    wrong_match: ["bad", "БИЛЕТ НА ДРУГОЙ МАТЧ"],
    cancelled: ["bad", "ЗАКАЗ ОТМЕНЁН"],
    invalid: ["bad", "НЕДЕЙСТВИТЕЛЬНЫЙ БИЛЕТ"],
    error: ["warn", "ОШИБКА, ПОВТОРИТЕ"],
  };

  function show(result, t, note) {
    const [cls, title] = RESULTS[result] || RESULTS.error;
    const box = $("result");
    box.className = cls;
    box.replaceChildren();
    const big = document.createElement("div"); big.className = "big"; big.textContent = title;
    box.append(big);
    const lines = [];
    if (result === "used" && t && t.usedAt) lines.push(`Вход был в ${time(t.usedAt)}${t.usedBy ? ", " + t.usedBy : ""}`);
    if (result === "wrong_match" && t && t.match) lines.push(`Билет на: ${t.match.title}, ${when(t.match.startsAt)}`);
    if (note) lines.push(note);
    if (t) {
      const sub = document.createElement("div"); sub.className = "sub"; sub.textContent = t.label;
      box.append(sub);
      const info = document.createElement("div"); info.className = "info";
      info.textContent = [t.holder, t.orderId].filter(Boolean).join(" · ");
      box.append(info);
    }
    if (lines.length) {
      const extra = document.createElement("div"); extra.className = "info"; extra.textContent = lines.join(" · ");
      box.append(extra);
    }
  }

  async function check(raw) {
    if (busy) return;
    const code = extract(raw);
    if (!code) return;
    busy = true;
    localStorage.setItem("fc_gate", $("gate").value.trim());
    try {
      const r = await api("/api/staff/checkin", { code, matchId: $("match").value, gate: $("gate").value.trim() });
      if (r.result === "ok") { passed++; $("count").textContent = `Прошло: ${passed}`; }
      show(r.result, r.ticket, r.result === "invalid" ? "Проверьте код или попросите гостя открыть билет" : "");
    } catch (e) {
      if (e.status === 401) return showLogin("Сессия закончилась, войдите снова");
      show("error", null, e.status === 429 ? "Слишком много проверок подряд, подождите минуту" : "");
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

  function loop() {
    if (!stream) return;
    if (video.readyState >= video.HAVE_ENOUGH_DATA && window.jsQR) {
      const k = Math.min(1, 720 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * k); canvas.height = Math.round(video.videoHeight * k);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const found = jsQR(img.data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" });
      if (found && found.data) onDecoded(found.data);
    }
    raf = requestAnimationFrame(loop);
  }

  async function toggleCamera() {
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null; cancelAnimationFrame(raf);
      video.classList.add("hidden"); video.srcObject = null;
      $("camBtn").textContent = "Включить камеру";
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    } catch (_) {
      show("error", null, "Камера недоступна: разрешите доступ в браузере или введите код вручную");
      return;
    }
    video.srcObject = stream;
    video.classList.remove("hidden");
    await video.play().catch(() => {});
    $("camBtn").textContent = "Выключить камеру";
    loop();
  }

  async function loadMatches() {
    const me = await api("/api/staff/me");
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
    $("password").focus();
  }
  async function showScanner() {
    $("loginBox").classList.add("hidden");
    $("scanBox").classList.remove("hidden");
    $("gate").value = localStorage.getItem("fc_gate") || "";
    await loadMatches();
  }

  $("loginBtn").addEventListener("click", async () => {
    $("loginMsg").textContent = "";
    try {
      await api("/api/staff/login", { password: $("password").value });
      $("password").value = "";
      await showScanner();
    } catch (e) {
      $("loginMsg").textContent = e.status === 401 ? "Неверный пароль" : e.status === 503 ? "Сканер не настроен на сервере" : "Не удалось войти, попробуйте ещё раз";
    }
  });
  $("password").addEventListener("keydown", e => { if (e.key === "Enter") $("loginBtn").click(); });
  $("camBtn").addEventListener("click", toggleCamera);
  $("manualBtn").addEventListener("click", () => { const v = $("manual").value; $("manual").value = ""; check(v); });
  $("manual").addEventListener("keydown", e => { if (e.key === "Enter") $("manualBtn").click(); });

  api("/api/staff/me").then(showScanner).catch(() => showLogin(""));
})();
