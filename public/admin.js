(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "value") el.value = v;
      else if (k === "checked") el.checked = !!v;
      else if (v === true) el.setAttribute(k, "");
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) { if (kid == null || kid === false) continue; el.append(kid instanceof Node ? kid : String(kid)); }
    return el;
  }
  const money = n => Number(n).toLocaleString("ru-RU") + " ₸";
  const STATUS = { draft: "Черновик", on_sale: "В продаже", closed: "Продажа закрыта" };
  const fmtDT = iso => new Date(iso).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const toInput = iso => new Date(new Date(iso).getTime() + 5 * 3600e3).toISOString().slice(0, 16);
  const fromInput = v => new Date(v + ":00+05:00").toISOString();

  let meta = null, matches = [], current = null, draft = null, dirty = false, tab = "main";
  let saveMsg = null, saveBtn = null;
  const rangeCells = new Map();

  function toast(msg, err) {
    const t = $("#toast");
    t.textContent = msg; t.className = "show" + (err ? " err" : "");
    clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 3200);
  }
  async function api(url, opts = {}) {
    const init = { credentials: "same-origin", ...opts, headers: { ...(opts.body ? { "Content-Type": "application/json" } : {}) } };
    const r = await fetch(url, init);
    let j = null;
    try { j = await r.json(); } catch (_) { /* не json */ }
    if (r.status === 401) { showLogin(); throw new Error("unauthorized"); }
    if (!r.ok) { const e = new Error((j && j.error) || String(r.status)); e.data = j; e.status = r.status; throw e; }
    return j;
  }
  const errText = e => (e.data && e.data.details ? e.data.details.join("; ") : ({
    has_orders: "На этот матч есть заказы: удалить нельзя, закройте продажу.",
    storage_unavailable: "Хранилище временно недоступно, повторите.",
    validation: "Проверьте поля.",
    bad_image_type: "Подходят только PNG, JPG и WebP.", too_big: "Файл слишком большой: уменьшите картинку.",
    bad_image: "Не удалось прочитать картинку.", too_many_images: "Загружено слишком много картинок.",
  })[e.message] || "Ошибка: " + e.message);

  // ---------- вход ----------
  function showLogin() { $("#app").classList.add("hidden"); $("#login").classList.remove("hidden"); $("#pw").focus(); }
  async function showApp() {
    $("#login").classList.add("hidden"); $("#app").classList.remove("hidden");
    if (!meta) meta = await api("/api/admin/meta");
    await loadMatches();
    if (!current || !matchById(current)) { current = matches[0] ? matches[0].id : null; draft = current ? makeDraft(matchById(current)) : null; }
    renderList(); render();
  }
  $("#loginForm").addEventListener("submit", async e => {
    e.preventDefault();
    $("#loginErr").textContent = "";
    try {
      await api("/api/admin/login", { method: "POST", body: JSON.stringify({ password: $("#pw").value }) });
      $("#pw").value = "";
      await showApp();
    } catch (err) {
      $("#loginErr").textContent = err.message === "bad_password" ? "Неверный пароль" : err.message === "too_many_requests" ? "Слишком много попыток, подождите 10 минут"
        : err.message === "admin_disabled" ? "Вход отключён: на сервере не задан ADMIN_PASSWORD" : "Не удалось войти";
    }
  });
  $("#logout").addEventListener("click", async () => { try { await api("/api/admin/logout", { method: "POST", body: "{}" }); } catch (_) { /* ignore */ } showLogin(); });

  // ---------- данные ----------
  const matchById = id => matches.find(m => m.id === id);
  async function loadMatches() { matches = (await api("/api/admin/matches")).matches; }
  function makeDraft(m) {
    return {
      title: m.title, home: m.home, away: m.away, venue: m.venue, startsAt: m.startsAt, status: m.status,
      demoFill: m.demoFill, maxSeatsPerOrder: m.maxSeatsPerOrder, closed: new Set(m.closedSectors),
      awayLogo: m.awayLogo || null, cubeImage: m.cubeImage || null, cubeInfo: m.cubeInfo !== false,
      queue: { enabled: !!(m.queue && m.queue.enabled), perMinute: m.queue ? m.queue.perMinute : 60 },
      tiers: m.tiers.map(t => ({ ...t })), sectorPrices: { ...m.sectorPrices },
      vip: JSON.parse(JSON.stringify(m.vip || {})),
      activities: JSON.parse(JSON.stringify(m.activities || [])),
    };
  }
  const payload = () => ({
    title: draft.title, home: draft.home, away: draft.away, venue: draft.venue, startsAt: draft.startsAt, status: draft.status,
    demoFill: draft.demoFill, maxSeatsPerOrder: draft.maxSeatsPerOrder, closedSectors: [...draft.closed],
    awayLogo: draft.awayLogo, cubeImage: draft.cubeImage, cubeInfo: draft.cubeInfo, queue: draft.queue,
    tiers: draft.tiers, sectorPrices: draft.sectorPrices, vip: draft.vip, activities: draft.activities,
  });
  function markDirty() {
    dirty = true;
    if (saveMsg) { saveMsg.textContent = "Есть несохранённые изменения"; saveMsg.classList.add("dirty"); }
    if (saveBtn) saveBtn.disabled = false;
  }
  function selectMatch(id) {
    if (dirty && !confirm("Несохранённые изменения будут потеряны. Продолжить?")) return;
    current = id; draft = makeDraft(matchById(id)); dirty = false; sel = new Set(); render(); renderList();
  }

  // ---------- список матчей ----------
  function renderList() {
    const box = $("#list"); box.replaceChildren();
    if (!matches.length) box.append(h("p", { class: "hint" }, "Матчей пока нет"));
    for (const m of matches) {
      const st = m.stats;
      box.append(h("div", { class: "mcard" + (m.id === current ? " active" : ""), onclick: () => selectMatch(m.id) },
        h("div", { class: "t" }, m.title, h("span", { class: "chip " + m.status }, STATUS[m.status])),
        h("div", { class: "s" }, fmtDT(m.startsAt)),
        h("div", { class: "s" }, `Продано ${st.soldReal + st.soldDemo} из ${st.capacity} · ${money(st.revenue)}`)));
    }
    $("#copyMatch").disabled = !current;
  }
  $("#newMatch").addEventListener("click", async () => {
    if (dirty && !confirm("Несохранённые изменения будут потеряны. Продолжить?")) return;
    try {
      const m = await api("/api/admin/matches", { method: "POST", body: "{}" });
      matches.unshift(m); current = m.id; draft = makeDraft(m); dirty = false; tab = "main"; renderList(); render(); toast("Матч создан как черновик");
    } catch (e) { toast(errText(e), true); }
  });
  $("#copyMatch").addEventListener("click", async () => {
    if (!current) return;
    if (dirty && !confirm("Несохранённые изменения не попадут в копию. Продолжить?")) return;
    try {
      const m = await api("/api/admin/matches", { method: "POST", body: JSON.stringify({ copyFrom: current }) });
      matches.unshift(m); current = m.id; draft = makeDraft(m); dirty = false; tab = "main"; renderList(); render(); toast("Копия создана как черновик: цены и закрытые секторы перенесены");
    } catch (e) { toast(errText(e), true); }
  });

  // ---------- редактор ----------
  function render() {
    const main = $("#main"); main.replaceChildren(); rangeCells.clear(); saveMsg = saveBtn = null;
    const m = matchById(current);
    if (!m) { main.append(h("p", { class: "hint" }, "Выберите матч слева или создайте новый")); return; }
    const st = m.stats;
    main.append(
      h("div", { class: "head" },
        h("h2", {}, m.title, h("span", { class: "chip " + m.status }, STATUS[m.status])),
        h("button", { class: "btn sm danger", onclick: deleteMatch }, "Удалить матч")),
      h("div", { class: "stats" },
        stat(st.capacity, "Вместимость (без закрытых секторов)"),
        stat(st.soldReal, "Продано билетов"),
        stat(money(st.revenue), "Выручка"),
        stat(st.orders, "Оплаченных заказов"),
        st.pending ? stat(st.pending, "Ждут оплату (места на брони)") : null,
        st.soldDemo ? stat(st.soldDemo, "Демо-места (условно проданные)") : null),
      h("div", { class: "tabs" }, ...[["main", "Основное"], ["prices", "Секторы и цены"], ["vip", "VIP-ложи"], ["acts", "Активности"], ["orders", "Заказы"], ["gate", "Вход"]].map(([k, label]) =>
        h("button", { class: "tab" + (tab === k ? " active" : ""), onclick: () => { tab = k; render(); } }, label))));
    if (tab === "main") main.append(mainTab());
    else if (tab === "prices") main.append(pricesTab());
    else if (tab === "vip") main.append(vipTab());
    else if (tab === "acts") main.append(activitiesTab());
    else if (tab === "gate") main.append(gateTab());
    else main.append(ordersTab());
    if (tab !== "orders" && tab !== "gate") {
      saveMsg = h("span", { class: "msg" + (dirty ? " dirty" : "") }, dirty ? "Есть несохранённые изменения" : "Все изменения сохранены");
      saveBtn = h("button", { class: "btn primary", disabled: !dirty, onclick: save }, "Сохранить");
      main.append(h("div", { class: "savebar" }, saveMsg, saveBtn));
    }
  }
  const stat = (v, l) => h("div", { class: "stat" }, h("div", { class: "v" }, v), h("div", { class: "l" }, l));

  async function save() {
    saveBtn.disabled = true;
    try {
      const m = await api(`/api/admin/matches/${current}`, { method: "PUT", body: JSON.stringify(payload()) });
      matches[matches.findIndex(x => x.id === current)] = m;
      draft = makeDraft(m); dirty = false; renderList(); render(); toast("Сохранено. Изменения уже на сайте (покупатели увидят их в течение 15 секунд)");
    } catch (e) { saveBtn.disabled = false; toast(errText(e), true); }
  }
  async function deleteMatch() {
    const m = matchById(current);
    if (!confirm(`Удалить матч «${m.title}»? Это действие нельзя отменить.`)) return;
    try {
      await api(`/api/admin/matches/${current}`, { method: "DELETE" });
      matches = matches.filter(x => x.id !== current); current = matches[0] ? matches[0].id : null; draft = current ? makeDraft(matchById(current)) : null; dirty = false;
      renderList(); render(); toast("Матч удалён");
    } catch (e) { toast(errText(e), true); }
  }

  // ---------- вкладка «Основное» ----------
  function field(label, input, hint) { return h("label", { class: "f" }, h("span", {}, label), input, hint ? h("div", { class: "hint" }, hint) : null); }
  function bound(el, apply) { el.addEventListener("input", () => { apply(el.value); markDirty(); }); return el; }
  function mainTab() {
    const info = h("div", { class: "card" }, h("h3", {}, "Матч"), h("div", { class: "grid2" },
      field("Название", bound(h("input", { type: "text", maxlength: 120, value: draft.title }), v => (draft.title = v))),
      field("Дата и время (Астана/Алматы, UTC+5)", bound(h("input", { type: "datetime-local", value: toInput(draft.startsAt) }), v => { if (v) draft.startsAt = fromInput(v); })),
      field("Хозяева", bound(h("input", { type: "text", maxlength: 60, value: draft.home }), v => (draft.home = v))),
      field("Гости", bound(h("input", { type: "text", maxlength: 60, value: draft.away }), v => (draft.away = v))),
      field("Площадка", bound(h("input", { type: "text", maxlength: 80, value: draft.venue }), v => (draft.venue = v))),
      field("Статус продажи", (() => {
        const sel = h("select", {}, ...Object.entries(STATUS).map(([k, label]) => h("option", { value: k }, label)));
        sel.value = draft.status; return bound(sel, v => (draft.status = v));
      })(), "Черновик не виден на сайте. «Продажа закрыта» — матч виден, но купить нельзя."),
      field("Максимум мест в одном заказе", bound(h("input", { type: "number", min: 1, max: 20, value: draft.maxSeatsPerOrder }), v => (draft.maxSeatsPerOrder = Number(v)))),
      field("Очередь ожидания на старте продажи", (() => {
        const on = h("input", { type: "checkbox", checked: draft.queue.enabled });
        const rate = h("input", { type: "number", min: 1, max: 600, value: draft.queue.perMinute, style: "width:110px" });
        on.addEventListener("change", () => { draft.queue.enabled = on.checked; markDirty(); });
        rate.addEventListener("input", () => { draft.queue.perMinute = Number(rate.value); markDirty(); });
        return h("div", { class: "line" }, on, h("span", {}, " включить · пускать в минуту: "), rate);
      })(), "Пока включено, покупатель видит свой номер в очереди и оформляет заказ только когда его пустят. Включайте за несколько минут до старта продажи, а выключите, когда продажа пойдёт спокойно."),
      field("Демо-заполнение, %", bound(h("input", { type: "number", min: 0, max: 80, step: 5, value: Math.round(draft.demoFill * 100) }), v => (draft.demoFill = Number(v) / 100)),
        "Условно «проданные» места для показа трибун с публикой. Они реально недоступны для покупки. Для боевых продаж поставьте 0.")));
    return h("div", {}, info, designCard());
  }

  // ---------- вкладка «Секторы и цены» ----------
  const SVGNS = "http://www.w3.org/2000/svg";
  function sv(tag, attrs = {}, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
    for (const kid of kids.flat()) if (kid != null) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  let sel = new Set(), mapMode = "status", pricesRefresh = null;

  function priceForRow(sector, row) {
    const o = draft.sectorPrices[sector];
    if (Number.isInteger(o)) return o;
    for (const t of draft.tiers) if (row <= t.maxRow) return t.price;
    return draft.tiers[draft.tiers.length - 1].price;
  }
  function bounds(sec) {
    let lo = Infinity, hi = -Infinity;
    for (let r = sec.rowMin; r <= sec.rowMax; r++) { const p = priceForRow(sec.name, r); lo = Math.min(lo, p); hi = Math.max(hi, p); }
    return { lo, hi };
  }
  const rangeText = sec => { const { lo, hi } = bounds(sec); return lo === hi ? money(lo) : `${money(lo)} – ${money(hi)}`; };
  const kfmt = n => (n >= 1000 ? String(Math.round(n / 100) / 10).replace(".", ",") + "к" : String(n));
  const shortPrice = sec => { const { lo, hi } = bounds(sec); return lo === hi ? Number(lo).toLocaleString("ru-RU") + " ₸" : `${kfmt(lo)}–${kfmt(hi)} ₸`; };
  const heat = tt => `hsl(${Math.round(215 - 175 * tt)} 70% ${Math.round(42 + 8 * tt)}%)`;
  const sectorMeta = name => meta.sectors.find(s => s.name === name);
  const soldOf = name => ((matchById(current).stats.bySector) || {})[name] || 0;

  function tiersCard() {
    const body = h("tbody");
    draft.tiers.forEach((t, idx) => {
      const last = idx === draft.tiers.length - 1;
      const changed = () => { markDirty(); if (pricesRefresh) pricesRefresh(); };
      body.append(h("tr", {},
        h("td", {}, h("input", { type: "text", maxlength: 40, value: t.label, onInput: e => { t.label = e.target.value; markDirty(); } })),
        h("td", {}, last ? "и далее" : h("input", { type: "number", min: 1, max: 98, value: t.maxRow, onInput: e => { t.maxRow = Number(e.target.value); changed(); } })),
        h("td", {}, h("input", { type: "number", min: 0, step: 500, value: t.price, onInput: e => { t.price = Math.round(Number(e.target.value)); changed(); } })),
        h("td", {}, draft.tiers.length > 1 ? h("button", { class: "btn sm", onclick: () => { draft.tiers.splice(idx, 1); markDirty(); render(); } }, "Убрать") : null)));
    });
    return h("div", { class: "card" }, h("h3", {}, "Тарифы по рядам"),
      h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Название"), h("th", {}, "Ряды до"), h("th", {}, "Цена, ₸"), h("th", {}))), body),
      h("div", { class: "tools", style: "margin-top:10px" },
        draft.tiers.length < 6 ? h("button", { class: "btn sm", onclick: () => {
          const last = draft.tiers[draft.tiers.length - 1], prev = draft.tiers.length > 1 ? draft.tiers[draft.tiers.length - 2].maxRow : 0;
          draft.tiers.splice(draft.tiers.length - 1, 0, { label: "Новый тариф", maxRow: Math.min(98, prev + 2), price: last.price });
          markDirty(); render();
        } }, "+ Добавить тариф") : null),
      h("div", { class: "hint" }, "Цена зависит от ряда. Для всего сектора можно задать фиксированную цену, она важнее тарифа."));
  }

  function pricesTab() {
    const wrap = h("div");
    const mapRefs = new Map(), rowRefs = new Map();
    let P = null;   // ссылки на живые элементы панели выбранных секторов

    // ----- общее изменение: всё перерисовывается сразу, без сохранения -----
    const applyChange = () => { markDirty(); refreshAll(); };
    const refreshAll = () => { updateMap(); updatePanel(); updateTable(); };
    pricesRefresh = refreshAll;
    const selectedList = () => meta.sectors.filter(s => sel.has(s.name));
    const setClosed = (list, closed) => { list.forEach(s => (closed ? draft.closed.add(s.name) : draft.closed.delete(s.name))); applyChange(); };
    const setFixed = (list, v) => { list.forEach(s => { if (v == null) delete draft.sectorPrices[s.name]; else draft.sectorPrices[s.name] = v; }); applyChange(); };

    // ----- схема зала -----
    const HM = window.HALL_MAP;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    const grow = ([x, y]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
    Object.values(HM.sectors).forEach(pts => pts.forEach(grow));
    Object.values(HM.vip).forEach(([a, b, c, d]) => { grow([a, b]); grow([c, d]); });
    const pad = 2;
    const svg = sv("svg", { viewBox: `${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`, class: "hall" },
      sv("defs", {}, sv("pattern", { id: "hatch", width: 1.3, height: 1.3, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
        sv("rect", { width: 1.3, height: 1.3, fill: "#2c3350" }), sv("line", { x1: 0, y1: 0, x2: 0, y2: 1.3, stroke: "#4b5478", "stroke-width": 0.5 }))),
      sv("rect", { x: -HM.court[0] / 2, y: -HM.court[1] / 2, width: HM.court[0], height: HM.court[1], rx: 0.6, fill: "#202a4d", stroke: "#3b4a7e", "stroke-width": 0.2 }),
      sv("text", { x: 0, y: 0.8, class: "court-label" }, "ПЛОЩАДКА"));
    for (const [label, [a, b, c, d]] of Object.entries(HM.vip)) {
      svg.append(sv("rect", { x: a, y: b, width: c - a, height: d - b, rx: 0.3, fill: "none", stroke: "#6d7aa8", "stroke-width": 0.15, "stroke-dasharray": "0.6 0.4" }),
        sv("text", { x: (a + c) / 2, y: (b + d) / 2 + 0.45, class: "vip-label" }, label));
    }
    const centroid = pts => {
      let A = 0, cx = 0, cy = 0;
      for (let i = 0; i < pts.length; i++) {
        const [xa, ya] = pts[i], [xb, yb] = pts[(i + 1) % pts.length], f = xa * yb - xb * ya;
        A += f; cx += (xa + xb) * f; cy += (ya + yb) * f;
      }
      return Math.abs(A) < 1e-6 ? pts[0] : [cx / (3 * A), cy / (3 * A)];
    };
    for (const sec of meta.sectors) {
      const pts = HM.sectors[sec.name];
      if (!pts) continue;
      const [cx, cy] = centroid(pts);
      const g = sv("g", { class: "sec" });
      const poly = sv("polygon", { points: pts.map(q => q.join(",")).join(" ") });
      const l1 = sv("text", { x: cx, y: cy - 0.5, class: "l1" }, sec.name);
      const l2 = sv("text", { x: cx, y: cy + 0.8, class: "l2" });
      const l3 = sv("text", { x: cx, y: cy + 1.9, class: "l3" });
      g.append(poly, l1, l2, l3);
      g.addEventListener("click", e => {
        if (e.ctrlKey || e.shiftKey || e.metaKey) { if (sel.has(sec.name)) sel.delete(sec.name); else sel.add(sec.name); }
        else if (sel.size === 1 && sel.has(sec.name)) sel.clear(); else sel = new Set([sec.name]);
        buildPanel(); updateMap();
      });
      svg.append(g);
      mapRefs.set(sec.name, { g, poly, l2, l3 });
    }

    function updateMap() {
      const open = meta.sectors.filter(s => !draft.closed.has(s.name)).map(bounds);
      const gmin = Math.min(...open.map(b => b.lo)), gmax = Math.max(...open.map(b => b.hi));
      for (const sec of meta.sectors) {
        const r = mapRefs.get(sec.name);
        if (!r) continue;
        const closed = draft.closed.has(sec.name), b = bounds(sec);
        let fill;
        if (closed) fill = "url(#hatch)";
        else if (mapMode === "price") fill = heat(gmax > gmin ? ((b.lo + b.hi) / 2 - gmin) / (gmax - gmin) : 0.5);
        else fill = sec.tier === "lower" ? "#2f6bff" : "#2352b8";
        r.poly.setAttribute("fill", fill);
        r.g.classList.toggle("sel", sel.has(sec.name));
        r.g.classList.toggle("closed", closed);
        r.l2.textContent = closed ? "закрыт" : shortPrice(sec);
        r.l3.textContent = `продано ${soldOf(sec.name)}`;
      }
    }

    // ----- панель выбранных секторов -----
    const panelBox = h("div", { class: "panel" });
    function buildPanel() {
      panelBox.replaceChildren(); P = null;
      const list = selectedList();
      if (!list.length) { panelBox.append(h("h4", {}, "Сектор не выбран"), h("p", { class: "hint" }, "Нажмите на сектор на схеме. Ctrl или Shift + клик — выбрать несколько.")); return; }
      const one = list.length === 1 ? list[0] : null;
      const fix = h("input", { type: "number", min: 0, step: 500, placeholder: one ? "по тарифу" : "цена, ₸" });
      if (one) fix.addEventListener("input", () => { if (fix.value === "") delete draft.sectorPrices[one.name]; else draft.sectorPrices[one.name] = Math.round(Number(fix.value)); applyChange(); });
      P = { list, one, fix, status: h("div", { class: "pstatus" }), info: h("div", { class: "hint" }), price: h("div", { class: "pprice" }) };
      const parts = [
        h("h4", {}, one ? `Сектор ${one.name}` : `Выбрано секторов: ${list.length}`),
        P.status, P.info, P.price,
        h("div", { class: "pbtns" },
          h("button", { class: "btn danger", onclick: () => setClosed(list, true) }, "Закрыть для продажи"),
          h("button", { class: "btn primary", onclick: () => setClosed(list, false) }, "Открыть для продажи")),
        h("label", { class: "f", style: "margin-top:12px" }, h("span", {}, one ? "Фиксированная цена сектора, ₸" : "Фиксированная цена для выбранных, ₸"), fix),
        one ? h("div", { class: "hint" }, "Пусто — цена по тарифам.") : h("div", { class: "pbtns" },
          h("button", { class: "btn sm", onclick: () => { const v = Math.round(Number(fix.value)); if (!fix.value || !(v >= 0)) { toast("Введите цену", true); return; } setFixed(list, v); } }, "Задать цену"),
          h("button", { class: "btn sm", onclick: () => { fix.value = ""; setFixed(list, null); } }, "Вернуть тариф")),
        one ? h("button", { class: "btn sm", style: "margin-top:10px", onclick: () => { fix.value = ""; setFixed([one], null); } }, "Вернуть тариф") : null];
      panelBox.append(...parts.filter(Boolean));
      updatePanel();
    }
    function updatePanel() {
      if (!P) return;
      const { list, one, fix } = P;
      const closedN = list.filter(s => draft.closed.has(s.name)).length;
      if (one) {
        const closed = draft.closed.has(one.name);
        P.status.textContent = closed ? "Закрыт для продажи" : "В продаже"; P.status.className = "pstatus " + (closed ? "bad" : "ok");
        P.info.textContent = `${one.tier === "lower" ? "Нижний" : "Верхний"} ярус · ряды ${one.rowMin}–${one.rowMax} · мест ${one.sellable} · продано ${soldOf(one.name)}`;
        P.price.textContent = "Цена: " + rangeText(one);
        if (document.activeElement !== fix) fix.value = Number.isInteger(draft.sectorPrices[one.name]) ? draft.sectorPrices[one.name] : "";
      } else {
        P.status.textContent = `В продаже: ${list.length - closedN}, закрыто: ${closedN}`; P.status.className = "pstatus";
        P.info.textContent = list.map(s => s.name).join(", ");
        P.price.textContent = "";
      }
    }

    // ----- панель инструментов над схемой -----
    const pick = f => { sel = new Set(meta.sectors.filter(f).map(s => s.name)); buildPanel(); updateMap(); };
    const modeBtn = (k, label) => h("button", { class: "btn sm" + (mapMode === k ? " active" : ""), onclick: e => {
      mapMode = k; e.target.parentElement.querySelectorAll(".btn").forEach(b => b.classList.remove("active")); e.target.classList.add("active"); updateMap();
    } }, label);
    const toolbar = h("div", { class: "tools" },
      h("span", { class: "hint" }, "Выбрать:"),
      h("button", { class: "btn sm", onclick: () => pick(() => true) }, "Все"),
      h("button", { class: "btn sm", onclick: () => pick(s => s.tier === "lower") }, "Нижний ярус"),
      h("button", { class: "btn sm", onclick: () => pick(s => s.tier === "upper") }, "Верхний ярус"),
      h("button", { class: "btn sm", onclick: () => pick(s => draft.closed.has(s.name)) }, "Закрытые"),
      h("button", { class: "btn sm", onclick: () => pick(() => false) }, "Снять выбор"),
      h("span", { class: "sp" }),
      h("span", { class: "hint" }, "Показать:"), modeBtn("status", "Статус"), modeBtn("price", "Цены"));

    // ----- таблица -----
    const body = h("tbody");
    for (const sec of meta.sectors) {
      const row = h("tr");
      const chk = h("input", { type: "checkbox" });
      chk.addEventListener("change", () => setClosed([sec], !chk.checked));
      const fix = h("input", { type: "number", min: 0, step: 500, placeholder: "по тарифу" });
      fix.addEventListener("input", () => {
        if (fix.value === "") delete draft.sectorPrices[sec.name]; else draft.sectorPrices[sec.name] = Math.round(Number(fix.value));
        applyChange();
      });
      const cell = h("td");
      row.append(h("td", {}, h("b", {}, sec.name)), h("td", {}, sec.tier === "lower" ? "Нижний" : "Верхний"), h("td", {}, `${sec.rowMin}–${sec.rowMax}`),
        h("td", {}, sec.sellable), h("td", {}, soldOf(sec.name)), h("td", {}, chk), h("td", {}, fix), cell);
      row.addEventListener("click", e => { if (e.target.tagName !== "INPUT") { sel = new Set([sec.name]); buildPanel(); updateMap(); } });
      rowRefs.set(sec.name, { row, chk, fix, cell });
      body.append(row);
    }
    function updateTable() {
      for (const sec of meta.sectors) {
        const r = rowRefs.get(sec.name), closed = draft.closed.has(sec.name);
        r.row.className = closed ? "off" : "";
        r.chk.checked = !closed;
        if (document.activeElement !== r.fix) r.fix.value = Number.isInteger(draft.sectorPrices[sec.name]) ? draft.sectorPrices[sec.name] : "";
        r.cell.textContent = rangeText(sec);
      }
    }

    wrap.append(
      h("div", { class: "card" }, h("h3", {}, "Схема зала"),
        h("div", { class: "hint", style: "margin-bottom:8px" }, "Изменения видны на схеме сразу, до сохранения. Закрытый сектор штрихуется. Нажмите «Сохранить», чтобы применить на сайте."),
        toolbar,
        h("div", { class: "hallwrap" }, h("div", {}, svg), panelBox)),
      tiersCard(),
      h("div", { class: "card" }, h("h3", {}, "Все секторы списком"),
        h("table", {}, h("thead", {}, h("tr", {}, ...["Сектор", "Ярус", "Ряды", "Мест", "Продано", "В продаже", "Фикс. цена, ₸", "Цена"].map(x => h("th", {}, x)))), body)));
    buildPanel(); refreshAll();
    return wrap;
  }

  // ---------- вкладка «Заказы» ----------
  function ticketCell(o) {
    const tickets = o.tickets || [];
    if (!tickets.length) return "—";
    return h("details", {},
      h("summary", {}, `${o.ticketsUsed} из ${o.ticketsTotal} прошли на вход`),
      ...tickets.map(tk => h("div", { class: "hint", style: "margin:8px 0" },
        h("a", { href: `/t/${tk.code}`, target: "_blank", rel: "noopener", style: "color:#87cee6" }, tk.label), h("br"),
        tk.usedAt ? `Вход ${fmtDT(tk.usedAt)}${tk.usedBy ? " · " + tk.usedBy : ""}${tk.usedStaff ? " · " + tk.usedStaff : ""} ` : "Ещё не проходил ",
        tk.usedAt ? h("button", { class: "btn sm", onclick: async () => {
          if (!confirm("Сбросить вход по этому билету? Билет снова станет действительным.")) return;
          try { await api(`/api/admin/tickets/${tk.code}/reset`, { method: "POST", body: "{}" }); toast("Вход сброшен"); render(); }
          catch (e) { toast(errText(e), true); }
        } }, "Сбросить") : null)));
  }
  // страница списка заказов запоминается, пока выбран тот же матч
  let ordersView = { matchId: null, page: 1 };
  function ordersTab() {
    if (ordersView.matchId !== current) ordersView = { matchId: current, page: 1 };
    const box = h("div", { class: "card" }, h("h3", {}, "Заказы"), h("p", { class: "hint" }, "Загрузка…"));
    api(`/api/admin/orders?matchId=${encodeURIComponent(current)}&page=${ordersView.page}`).then(({ orders, total, page, pages }) => {
      ordersView.page = page;
      box.replaceChildren(h("h3", {}, "Заказы"),
        h("div", { class: "tools" }, h("a", { class: "btn sm", href: `/api/admin/orders.csv?matchId=${encodeURIComponent(current)}`, style: "text-decoration:none" }, "Скачать CSV"),
        h("button", { class: "btn sm", onclick: async () => {
          const to = prompt("Куда отправить тестовое письмо?", "");
          if (!to || !to.trim()) return;
          try { await api("/api/admin/mail-test", { method: "POST", body: JSON.stringify({ to: to.trim() }) }); toast("Письмо отправлено: проверьте входящие и спам"); }
          catch (e) { toast(errText(e), true); }
        } }, "Проверить почту")));
      if (!orders.length) { box.append(h("p", { class: "hint" }, "Заказов пока нет")); return; }
      const body = h("tbody");
      const PROV = { tarlan: "Tarlan", test: "тестовая оплата", demo: "демо" };
      const DELIV = { sent: "отправлено", logged: "в логе", skipped: "не настроено", failed: "ошибка" };
      for (const o of orders) {
        const p = o.payment || {};
        const payInfo = h("div", { class: "hint" }, [PROV[p.provider] || p.provider, p.transactionId ? `№ ${p.transactionId}` : null, p.maskedPan || null].filter(Boolean).join(" · "));
        const acts = h("div", { class: "acts-row" });
        if (o.status === "paid" || o.status === "pending") acts.append(h("button", { class: "btn sm danger", onclick: async () => {
          const warn = o.status === "paid" && p.provider === "tarlan" ? " Деньги вернуть нужно отдельно, в кабинете Tarlan." : "";
          if (!confirm(`Отменить заказ ${o.id}? Места вернутся в продажу, билеты перестанут действовать.${warn}`)) return;
          try { await api(`/api/admin/orders/${o.id}/cancel`, { method: "POST", body: "{}" }); await loadMatches(); renderList(); render(); toast("Заказ отменён, места свободны"); }
          catch (e) { toast(errText(e), true); }
        } }, "Отменить"));
        if (o.status === "paid") acts.append(h("button", { class: "btn sm", onclick: async () => {
          try { const r = await api(`/api/admin/orders/${o.id}/resend`, { method: "POST", body: "{}" }); toast(`Почта: ${DELIV[r.delivery.email] || r.delivery.email}, SMS: ${DELIV[r.delivery.sms] || r.delivery.sms}`); render(); }
          catch (e) { toast(errText(e), true); }
        } }, "Отправить снова"));
        if (o.status === "paid") acts.append(h("button", { class: "btn sm", onclick: () => { navigator.clipboard.writeText(o.orderUrl).then(() => toast("Ссылка на заказ скопирована: можно отправить покупателю")); } }, "Ссылка"));
        if (p.provider === "tarlan" && o.status !== "paid") acts.append(h("button", { class: "btn sm", onclick: async () => {
          try { const r = await api(`/api/admin/orders/${o.id}/check-payment`, { method: "POST", body: "{}" }); toast(`Tarlan: ${r.tarlan ? r.tarlan.code : "платёж не найден"}`); await loadMatches(); renderList(); render(); }
          catch (e) { toast(errText(e), true); }
        } }, "Проверить в Tarlan"));
        if (o.status === "cancelled" && o.paidAt && !o.refund) acts.append(h("button", { class: "btn sm", onclick: async () => {
          const amount = prompt(`Сумма возврата, ₸ (не больше ${o.total}):`, String(o.total));
          if (amount === null) return;
          const note = prompt("Как вернули (например: карта, кабинет Tarlan, дата):", "") || "";
          try { await api(`/api/admin/orders/${o.id}/refund`, { method: "POST", body: JSON.stringify({ amount: Number(amount), note }) }); toast("Возврат отмечен"); render(); }
          catch (e) { toast(errText(e), true); }
        } }, "Отметить возврат"));
        if (!o.erasedAt) acts.append(h("button", { class: "btn sm danger", onclick: async () => {
          if (!confirm(`Стереть ФИО, телефон и почту по заказу ${o.id}? Билеты и суммы останутся.`)) return;
          try { await api(`/api/admin/orders/${o.id}/erase`, { method: "POST", body: "{}" }); toast("Данные покупателя стёрты"); render(); }
          catch (e) { toast(errText(e), true); }
        } }, "Стереть данные"));
        const d = o.delivery;
        body.append(h("tr", { class: ["cancelled", "failed", "expired"].includes(o.status) ? "off" : "" },
          h("td", {}, h("b", {}, o.id)), h("td", {}, fmtDT(o.createdAt)), h("td", {}, o.name), h("td", {}, o.phone, o.email ? h("div", { class: "hint" }, o.email) : null),
          h("td", {}, o.seatsText), h("td", {}, money(o.total)),
          h("td", {}, h("span", { class: "chip " + o.status }, o.statusText), payInfo, p.problem ? h("div", { class: "hint", style: "color:#ff8a8a" }, p.problem) : null,
            o.refund ? h("div", { class: "hint" }, `возврат ${money(o.refund.amount)}${o.refund.note ? " · " + o.refund.note : ""}`) : null,
            o.erasedAt ? h("div", { class: "hint" }, "данные покупателя стёрты") : null,
            d ? h("div", { class: "hint" }, `Почта: ${DELIV[d.email] || d.email} · SMS: ${DELIV[d.sms] || d.sms || "—"}`) : null),
          h("td", {}, ticketCell(o)), h("td", {}, acts)));
      }
      box.append(h("table", {}, h("thead", {}, h("tr", {}, ...["Заказ", "Время", "Покупатель", "Контакты", "Места", "Сумма", "Статус и оплата", "Билеты", ""].map(x => h("th", {}, x)))), body));
      if (pages > 1) {
        const prev = h("button", { class: "btn sm", onclick: () => { ordersView.page = page - 1; render(); } }, "‹ Назад");
        const next = h("button", { class: "btn sm", onclick: () => { ordersView.page = page + 1; render(); } }, "Дальше ›");
        prev.disabled = page <= 1; next.disabled = page >= pages;
        box.append(h("div", { class: "tools" }, prev, h("span", { class: "hint" }, ` страница ${page} из ${pages} · всего заказов: ${total} `), next));
      }
    }).catch(e => { if (e.message !== "unauthorized") box.replaceChildren(h("p", { class: "hint" }, "Не удалось загрузить заказы")); });
    return box;
  }

  // ---------- вкладка «Вход»: сколько прошло, по входам и валидаторам, последние проверки ----------
  const SCAN_TEXT = { ok: "прошёл", used: "повтор", invalid: "недействителен", wrong_match: "другой матч", cancelled: "отменён" };
  function gateTab() {
    const box = h("div", { class: "card" }, h("h3", {}, "Проверка на входе"), h("p", { class: "hint" }, "Загрузка…"));
    api(`/api/admin/scans?matchId=${encodeURIComponent(current)}`).then(({ summary, scans }) => {
      const list = (obj, empty) => Object.keys(obj).length ? h("table", {}, h("tbody", {}, ...Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => h("tr", {}, h("td", {}, k), h("td", {}, String(v)))))) : h("p", { class: "hint" }, empty);
      const body = h("tbody", {}, ...scans.map(s => h("tr", {},
        h("td", {}, fmtDT(s.at)), h("td", {}, h("span", { class: "scanres " + s.result }, SCAN_TEXT[s.result] || s.result)),
        h("td", {}, s.label || "—"), h("td", {}, s.gate), h("td", {}, s.staff))));
      box.replaceChildren(h("h3", {}, "Проверка на входе"),
        h("p", { class: "hint" }, "Валидаторы входят на странице ", h("a", { href: "/scan", target: "_blank", rel: "noopener", style: "color:#87cee6" }, "/scan"),
          " со своим логином (раздел «Валидаторы»). Инструкция для инструктажа: ", h("a", { href: "/scan-guide", target: "_blank", rel: "noopener", style: "color:#87cee6" }, "/scan-guide"), "."),
        h("div", { class: "stats" }, stat(summary.ok, "Прошли на вход"), stat(summary.total - summary.ok, "Отказов"),
          ...Object.entries(summary.byResult).filter(([k]) => k !== "ok").map(([k, v]) => stat(v, SCAN_TEXT[k] || k))),
        h("div", { class: "stats" }, h("div", { class: "stat" }, h("div", { class: "l" }, "По входам"), list(summary.byGate, "Пока никто не прошёл")),
          h("div", { class: "stat" }, h("div", { class: "l" }, "По валидаторам"), list(summary.byStaff, "Пока никто не прошёл"))),
        h("div", { class: "tools" }, h("button", { class: "btn sm", onclick: () => render() }, "Обновить")),
        scans.length ? h("table", {}, h("thead", {}, h("tr", {}, ...["Время", "Результат", "Билет", "Вход", "Валидатор"].map(x => h("th", {}, x)))), body) : h("p", { class: "hint" }, "Проверок пока не было"));
    }).catch(e => { if (e.message !== "unauthorized") box.replaceChildren(h("p", { class: "hint" }, "Не удалось загрузить журнал")); });
    return box;
  }

  // ---------- загрузка картинок ----------
  const blobToB64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(blob); });
  async function uploadImage(file, maxW, maxH) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("bad_image_type");
    const bmp = await createImageBitmap(file);
    let scale = Math.min(1, maxW / bmp.width, maxH / bmp.height);
    const png = file.type !== "image/jpeg";
    for (let attempt = 0; attempt < 6; attempt++) {
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, png ? "image/png" : "image/jpeg", 0.9));
      if (blob && blob.size <= 1.4e6) return api("/api/admin/media", { method: "POST", body: JSON.stringify({ data: await blobToB64(blob) }) });
      scale *= 0.75;
    }
    throw new Error("too_big");
  }
  function pickFile(cb) {
    const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", style: "display:none" });
    input.addEventListener("change", () => { if (input.files[0]) cb(input.files[0]); input.remove(); });
    document.body.append(input); input.click();
  }

  // картинка матча (логотип соперника, картинка куба)
  function imagePicker(label, hint, key, opts) {
    const box = h("div", { class: "picker" });
    const render = () => {
      box.replaceChildren();
      const id = draft[key], cls = "thumb" + (opts.wide ? " wide" : "");
      box.append(id ? h("img", { src: "/media/" + id, class: cls, alt: "" }) : h("div", { class: cls }, "нет"),
        h("div", {},
          h("button", { class: "btn sm", onclick: () => pickFile(async f => {
            try { const up = await uploadImage(f, opts.maxW, opts.maxH); draft[key] = up.id; markDirty(); render(); } catch (e) { toast(errText(e), true); }
          }) }, id ? "Заменить" : "Загрузить"),
          id ? h("button", { class: "btn sm danger", style: "margin-left:8px", onclick: () => { draft[key] = null; markDirty(); render(); } }, "Убрать") : null));
    };
    render();
    return h("div", { class: "f2" }, h("span", {}, label), box, hint ? h("div", { class: "hint" }, hint) : null);
  }
  // ---------- вкладка «VIP-ложи» ----------
  const VIP_MODE = { both: "По местам или целиком", seats: "Только по местам", whole: "Только целиком" };
  // ---------- вкладка «Активности»: схема с перетаскиванием ----------
  let actLevel = 0, actSel = null, visitCache = null;
  function activitiesTab() {
    const V = window.VENUE, HM = window.HALL_MAP, SVG = "http://www.w3.org/2000/svg";
    const kinds = meta.activityKinds || {};
    const acts = draft.activities;
    const s = (tag, attrs = {}, ...kids) => sv(tag, attrs, ...kids);
    const P = (x, z) => `${z.toFixed(2)},${(-x).toFixed(2)}`;      // мир -> SVG: сторона A сверху, B справа
    const svg = s("svg", { class: "actmap", viewBox: "-56 -60 112 120" });
    svg.append(s("polygon", { points: V.outline(3).map(([x, z]) => P(x, z)).join(" "), fill: "#16205a", stroke: "#87cee6", "stroke-width": 0.4 }));
    V.WINGS.forEach(w => svg.append(s("rect", { x: Math.min(w.z0, w.z1), y: -w.x1, width: Math.abs(w.z1 - w.z0), height: w.x1 - w.x0, fill: "#16205a", stroke: "#87cee6", "stroke-width": 0.4 })));
    for (const [name, poly] of Object.entries(HM.sectors)) {
      const sec = (meta.sectors || []).find(x => x.name === name);
      svg.append(s("polygon", { points: poly.map(([x, z]) => P(x, z)).join(" "), fill: sec && sec.tier === "lower" ? "#3b5bb0" : "#2c437f", stroke: "#0b1030", "stroke-width": 0.2 }));
    }
    svg.append(s("rect", { x: -HM.court[1] / 2, y: -HM.court[0] / 2, width: HM.court[1], height: HM.court[0], fill: "#c9955b", opacity: 0.85 }));
    V.VOMS.forEach(([x, z]) => svg.append(s("circle", { cx: z, cy: -x, r: 0.9, fill: "#0b0f22", stroke: "#87cee6", "stroke-width": 0.3 })));
    V.STAIRS.forEach(deg => { const [x, z] = V.at(deg, V.midR(deg)); svg.append(s("rect", { x: z - 1.6, y: -x - 1.6, width: 3.2, height: 3.2, fill: "none", stroke: "#87cee6", "stroke-width": 0.35, "stroke-dasharray": "0.6 0.4" })); });
    [["A", 0], ["B", 90], ["C", 180], ["D", 270]].forEach(([t, deg]) => { const [x, z] = V.at(deg, V.wallR(deg) + 4); svg.append(s("text", { x: z, y: -x + 1, class: "lbl", "text-anchor": "middle" }, t)); });
    const gates = s("g"); svg.append(gates);
    const drawGates = vis => (vis.entrances || []).forEach(e => { const [x, z] = V.at(e.angle, V.wallR(e.angle) + 1.2); gates.append(s("rect", { x: z - 3, y: -x - 1, width: 6, height: 2, rx: 0.6, fill: "#87cee6" })); });
    if (visitCache) drawGates(visitCache);
    else api("/api/admin/visit").then(r => { visitCache = r.visit; drawGates(visitCache); }).catch(() => {});

    const pinLayer = s("g"); svg.append(pinLayer);
    const rows = new Map();
    function drawPins() {
      pinLayer.replaceChildren();
      acts.forEach(a => {
        const active = !actLevel || a.level === actLevel, on = actSel === a;
        const g = s("g", { class: "pin", transform: `translate(${a.z} ${-a.x})`, opacity: active ? 1 : 0.22 });
        g.append(s("circle", { r: on ? 2.6 : 2.1, fill: a.level === 2 ? "#f0c179" : "#87cee6", stroke: on ? "#ffffff" : "#0a1230", "stroke-width": on ? 0.6 : 0.35 }));
        g.append(s("text", { "text-anchor": "middle", y: 0.85, fill: "#0a1230" }, a.kind === "food" ? "Е" : String(a.num)));
        g.append(s("title", {}, `${a.num}. ${a.title}`));
        if (active) g.addEventListener("pointerdown", e => startDrag(e, a, g));
        pinLayer.append(g);
      });
    }
    let drag = null;
    const toWorld = e => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; const p = pt.matrixTransform(svg.getScreenCTM().inverse()); return { x: -p.y, z: p.x }; };
    function startDrag(e, a, g) {
      e.preventDefault(); select(a);
      drag = { a, g }; g.classList.add("drag"); svg.setPointerCapture(e.pointerId);
    }
    svg.addEventListener("pointermove", e => {
      if (!drag) return;
      const w = toWorld(e);
      drag.a.x = Math.round(Math.max(-60, Math.min(60, w.x)) * 10) / 10;
      drag.a.z = Math.round(Math.max(-60, Math.min(60, w.z)) * 10) / 10;
      drag.g.setAttribute("transform", `translate(${drag.a.z} ${-drag.a.x})`);
    });
    const endDrag = () => { if (!drag) return; drag.g.classList.remove("drag"); drag = null; markDirty(); drawPins(); };
    svg.addEventListener("pointerup", endDrag); svg.addEventListener("pointercancel", endDrag);

    const list = h("div", { class: "actlist" });
    function select(a) {
      actSel = a; drawPins();
      rows.forEach((el, x) => el.classList.toggle("on", x === a));
      const el = rows.get(a); if (el) el.scrollIntoView({ block: "nearest" });
    }
    function drawList() {
      list.replaceChildren(); rows.clear();
      [...acts].sort((x, y) => x.level - y.level || x.num - y.num).forEach(a => {
        if (actLevel && a.level !== actLevel) return;
        const num = h("input", { type: "number", min: 1, max: 99, value: a.num });
        num.addEventListener("input", () => { a.num = Number(num.value); markDirty(); drawPins(); });
        const title = h("input", { type: "text", maxlength: 60, value: a.title, placeholder: "Название" });
        title.addEventListener("input", () => { a.title = title.value; markDirty(); });
        const text = h("input", { type: "text", maxlength: 200, value: a.text || "", placeholder: "Описание (необязательно)" });
        text.addEventListener("input", () => { a.text = text.value; markDirty(); });
        const lvl = h("select", {}, h("option", { value: 1 }, "1 этаж"), h("option", { value: 2 }, "2 этаж")); lvl.value = String(a.level);
        lvl.addEventListener("change", () => { a.level = Number(lvl.value); markDirty(); drawPins(); drawList(); });
        const kind = h("select", {}, ...Object.entries(kinds).map(([k, l]) => h("option", { value: k }, l))); kind.value = a.kind;
        kind.addEventListener("change", () => { a.kind = kind.value; markDirty(); drawPins(); });
        const rot = h("input", { type: "number", min: 0, max: 359, step: 15, value: a.rot || 0, title: "Поворот модели, градусов", style: "max-width:80px;flex:0 0 80px" });
        rot.addEventListener("input", () => { a.rot = Number(rot.value) || 0; markDirty(); });
        const del = h("button", { class: "btn sm danger", onclick: () => { acts.splice(acts.indexOf(a), 1); if (actSel === a) actSel = null; markDirty(); drawPins(); drawList(); } }, "Убрать");
        const row = h("div", { class: "actrow" + (actSel === a ? " on" : "") }, num, title, h("div", { class: "r2" }, lvl, kind, rot, del), h("div", { class: "r2" }, text));
        row.addEventListener("focusin", () => { if (actSel !== a) { actSel = a; drawPins(); rows.forEach((el, x) => el.classList.toggle("on", x === a)); } });
        rows.set(a, row); list.append(row);
      });
      if (!list.children.length) list.append(h("p", { class: "hint" }, "Активностей нет. Добавьте первую кнопкой выше."));
    }
    const filter = h("div", { class: "tabs", style: "margin:0" }, ...[[0, "Оба этажа"], [1, "1 этаж"], [2, "2 этаж"]].map(([v, l]) =>
      h("button", { class: "tab" + (actLevel === v ? " active" : ""), onclick: () => { actLevel = v; render(); } }, l)));
    const add = h("button", { class: "btn sm", onclick: () => {
      const num = Math.min(99, Math.max(0, ...acts.map(x => Number(x.num) || 0)) + 1);
      const level = actLevel || 1, deg = 300, [x, z] = V.at(deg, V.midR(deg));
      const a = { num, title: "Новая активность", text: "", level, kind: "stand", x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, rot: 0 };
      acts.push(a); actSel = a; markDirty(); drawPins(); drawList(); select(a);
    } }, "+ Добавить");
    const reset = h("button", { class: "btn sm", onclick: () => {
      if (!confirm("Заменить список активностей этого матча стандартным (27 точек из карт матча + фудкорт)?")) return;
      acts.splice(0, acts.length, ...JSON.parse(JSON.stringify(meta.defaultActivities || []))); actSel = null; markDirty(); drawPins(); drawList();
    } }, "Стандартный список");
    drawPins(); drawList();
    return h("div", { class: "card" },
      h("h3", {}, "Активности вокруг трибун на этот матч"),
      h("p", { class: "hint" }, "Перетаскивайте номера по схеме. Голубые — 1 этаж (фойе), золотые — 2 этаж (вокруг трибун). Сторона A сверху. Тёмные кружки — входы на трибуны, пунктир — лестницы, голубые полоски — входы в здание. Изменения попадут на сайт после «Сохранить»."),
      h("div", { class: "tools", style: "margin-bottom:10px" }, filter, add, reset),
      h("div", { class: "actwrap" }, svg, list));
  }

  function vipTab() {
    const sold = matchById(current).stats.bySector || {};
    const cards = ["VIP 1", "VIP 2", "VIP 3", "VIP 4"].map(name => {
      const v = draft.vip[name] || (draft.vip[name] = { open: false, seats: 0, mode: "both", seatPrice: 30000, boxPrice: null });
      const whole = h("div", { class: "hint" });
      const refreshWhole = () => { whole.textContent = v.boxPrice === null ? `Цена ложи целиком: ${money(v.seatPrice * v.seats)} (места × цена места)` : ""; };
      const open = h("input", { type: "checkbox", checked: v.open });
      open.addEventListener("change", () => { v.open = open.checked; markDirty(); });
      const mode = h("select", {}, ...Object.entries(VIP_MODE).map(([k, l]) => h("option", { value: k }, l)));
      mode.value = v.mode;
      mode.addEventListener("change", () => { v.mode = mode.value; markDirty(); });
      const num = (key, props, nullable) => {
        const el = h("input", { type: "number", min: 0, ...props, value: v[key] === null ? "" : v[key] });
        el.addEventListener("input", () => { v[key] = el.value === "" && nullable ? null : Math.round(Number(el.value)); markDirty(); refreshWhole(); });
        return el;
      };
      refreshWhole();
      const n = sold[name] || 0;
      return h("div", { class: "card" },
        h("h3", {}, name, n ? h("span", { class: "hint", style: "margin-left:10px" }, `продано мест: ${n}`) : null),
        h("label", { class: "checkline" }, open, "Ложа в продаже на этот матч"),
        h("div", { class: "grid2" },
          field("Количество мест", num("seats", { max: 40 })),
          field("Как продаётся", mode),
          field("Цена одного места, ₸", num("seatPrice", { step: 500 })),
          field("Цена всей ложи, ₸", num("boxPrice", { step: 1000, placeholder: "авто" }, true), "Пусто — считается как места × цена места. Заполните, чтобы дать скидку на всю ложу.")),
        whole);
    });
    return h("div", {}, h("div", { class: "hint", style: "margin-bottom:10px" }, "Настройки действуют только для этого матча. Если в ложе уже продано хотя бы одно место, целиком её купить нельзя. Уже оформленные заказы при изменении настроек не меняются."), ...cards);
  }

  function designCard() {
    const info = h("input", { type: "checkbox", checked: draft.cubeInfo });
    info.addEventListener("change", () => { draft.cubeInfo = info.checked; markDirty(); });
    return h("div", { class: "card" }, h("h3", {}, "Оформление матча"), h("div", { class: "grid2" },
      imagePicker("Логотип соперника (для бортов «следующий матч»)", "PNG с прозрачным фоном, квадратный.", "awayLogo", { maxW: 512, maxH: 512 }),
      h("div", {}, imagePicker("Картинка для куба-табло", "Формат 2400×832 (около 2,9:1). Логотипы по краям, середина свободна. Без картинки куб показывает стандартное оформление.", "cubeImage", { maxW: 2400, maxH: 832, wide: true }),
        h("label", { class: "checkline" }, info, "Показывать время и дату матча в центре куба"))));
  }

  // ---------- борты и спонсоры ----------
  let view = "matches", boardsData = null, boardsDraft = [], boardsDirty = false, previewPlayer = null, previewRaf = 0, boardsSaveBtn = null, boardsMsg = null, keySeq = 0;
  const KIND_LABEL = s => s.kind === "match" ? `Следующий матч · ${s.lang === "kk" ? "қаз" : "рус"}` : s.kind === "text" ? "Текст" : s.group === "sponsor" ? "Спонсор" : "Баннер";

  function setView(v) {
    if (v === view) return;
    if (view === "matches" && dirty && !confirm("Несохранённые изменения матча будут потеряны. Продолжить?")) return;
    if (view === "boards" && boardsDirty && !confirm("Несохранённые изменения бортов будут потеряны. Продолжить?")) return;
    if (view === "vip" && vipDirty && !confirm("Несохранённые изменения описаний лож будут потеряны. Продолжить?")) return;
    if (view === "visit" && visitDirty && !confirm("Несохранённые изменения будут потеряны. Продолжить?")) return;
    view = v;
    $("#navMatches").classList.toggle("active", v === "matches"); $("#navBoards").classList.toggle("active", v === "boards"); $("#navVip").classList.toggle("active", v === "vip"); $("#navVisit").classList.toggle("active", v === "visit"); $("#navStaff").classList.toggle("active", v === "staff");
    $(".layout").classList.toggle("hidden", v !== "matches"); $("#boardsView").classList.toggle("hidden", v !== "boards"); $("#vipView").classList.toggle("hidden", v !== "vip"); $("#visitView").classList.toggle("hidden", v !== "visit"); $("#staffView").classList.toggle("hidden", v !== "staff");
    cancelAnimationFrame(previewRaf);
    if (v === "staff") loadStaff().catch(e => { if (e.message !== "unauthorized") toast(errText(e), true); });
    if (v === "vip") loadVip().catch(e => { if (e.message !== "unauthorized") toast(errText(e), true); });
    if (v === "visit") loadVisit().catch(e => { if (e.message !== "unauthorized") toast(errText(e), true); });
    if (v === "boards") loadBoards().catch(e => { if (e.message !== "unauthorized") toast(errText(e), true); });
    else if (dirty) { /* остаёмся на текущем черновике матча */ }
  }
  $("#navMatches").addEventListener("click", () => setView("matches"));
  $("#navBoards").addEventListener("click", () => setView("boards"));
  $("#navVip").addEventListener("click", () => setView("vip"));
  $("#navVisit").addEventListener("click", () => setView("visit"));
  $("#navStaff").addEventListener("click", () => setView("staff"));

  // ---------- валидаторы ----------
  let staffData = null, staffNewPw = null;   // staffNewPw: { login, password } — показывается один раз
  async function loadStaff() { staffData = await api("/api/admin/validators"); renderStaff(); }
  function renderStaff() {
    const root = $("#staffView"); root.replaceChildren();
    const name = h("input", { type: "text", maxlength: 60, placeholder: "Имя и фамилия" });
    const login = h("input", { type: "text", maxlength: 32, placeholder: "логин латиницей, например aigerim" });
    const create = async () => {
      try {
        const r = await api("/api/admin/validators", { method: "POST", body: JSON.stringify({ name: name.value, login: login.value }) });
        staffNewPw = { login: r.validator.login, name: r.validator.name, password: r.password };
        await loadStaff(); toast("Валидатор создан");
      } catch (e) { toast(errText(e), true); }
    };
    const pwCard = staffNewPw ? h("div", { class: "pwbox" },
      h("div", {}, `Данные для входа: ${staffNewPw.name}. Пароль показывается только сейчас, передайте его валидатору лично.`),
      h("div", { style: "margin-top:8px" }, "Логин: ", h("code", {}, staffNewPw.login), " · Пароль: ", h("code", {}, staffNewPw.password)),
      h("div", { class: "acts-row", style: "margin-top:10px" },
        h("button", { class: "btn sm", onclick: () => navigator.clipboard.writeText(`Сканер: ${location.origin}/scan\nЛогин: ${staffNewPw.login}\nПароль: ${staffNewPw.password}\nИнструкция: ${location.origin}/scan-guide`).then(() => toast("Скопировано")) }, "Скопировать для отправки"),
        h("button", { class: "btn sm", onclick: () => { staffNewPw = null; renderStaff(); } }, "Скрыть"))) : null;
    const rows = staffData.validators.map(v => h("tr", { class: v.active ? "" : "off" },
      h("td", {}, h("b", {}, v.name)), h("td", {}, v.login), h("td", {}, v.active ? "активен" : "отключён"),
      h("td", {}, v.lastLoginAt ? fmtDT(v.lastLoginAt) : "ещё не входил"),
      h("td", {}, h("div", { class: "acts-row" },
        h("button", { class: "btn sm", onclick: async () => {
          if (!confirm(`Выдать ${v.name} новый пароль? Старый перестанет работать.`)) return;
          try { const r = await api(`/api/admin/validators/${v.id}/password`, { method: "POST", body: "{}" }); staffNewPw = { login: v.login, name: v.name, password: r.password }; await loadStaff(); }
          catch (e) { toast(errText(e), true); }
        } }, "Новый пароль"),
        h("button", { class: "btn sm", onclick: async () => {
          try { await api(`/api/admin/validators/${v.id}`, { method: "PATCH", body: JSON.stringify({ active: !v.active }) }); await loadStaff(); toast(v.active ? "Отключён: сканер у него сразу закроется" : "Снова активен"); }
          catch (e) { toast(errText(e), true); }
        } }, v.active ? "Отключить" : "Включить"),
        h("button", { class: "btn sm danger", onclick: async () => {
          if (!confirm(`Удалить валидатора ${v.name}? Журнал проверок сохранится.`)) return;
          try { await api(`/api/admin/validators/${v.id}`, { method: "DELETE" }); await loadStaff(); }
          catch (e) { toast(errText(e), true); }
        } }, "Удалить")))));
    root.append(h("div", { class: "bview" },
      h("h2", {}, "Валидаторы на входе"),
      h("p", { class: "hint" }, "У каждого сотрудника свой логин и пароль: в журнале видно, кто пропустил каждого зрителя, а отключённый валидатор сразу теряет доступ. Сканер: ",
        h("a", { href: "/scan", target: "_blank", rel: "noopener", style: "color:#87cee6" }, location.origin + "/scan"), " · инструкция для инструктажа: ",
        h("a", { href: "/scan-guide", target: "_blank", rel: "noopener", style: "color:#87cee6" }, "/scan-guide"), "."),
      pwCard,
      h("div", { class: "card" }, h("h3", {}, "Добавить валидатора"),
        h("div", { class: "acts-row" }, h("div", { style: "flex:1;min-width:200px" }, name), h("div", { style: "flex:1;min-width:200px" }, login), h("button", { class: "btn primary", onclick: create }, "Создать и выдать пароль"))),
      h("div", { class: "card" }, h("h3", {}, `Список (${staffData.validators.length})`),
        staffData.validators.length ? h("table", {}, h("thead", {}, h("tr", {}, ...["Имя", "Логин", "Статус", "Последний вход", ""].map(x => h("th", {}, x)))), h("tbody", {}, ...rows))
          : h("p", { class: "hint" }, "Пока никого нет. Добавьте валидаторов перед матчем.")),
      staffData.sharedPassword ? h("p", { class: "hint" }, "Ещё работает общий вход по паролю STAFF_PASSWORD (поле логина пустое). Когда раздадите личные логины, его можно убрать из настроек сервера.") : null));
  }

  // ---------- раздел «Как пройти» ----------
  let visitDraft = null, visitDirty = false, visitSaveBtn = null, visitMsg = null;
  async function loadVisit() {
    visitDraft = (await api("/api/admin/visit")).visit; visitDirty = false;
    renderVisit();
  }
  function markVisitDirty() {
    visitDirty = true;
    if (visitMsg) { visitMsg.textContent = "Есть несохранённые изменения"; visitMsg.classList.add("dirty"); }
    if (visitSaveBtn) visitSaveBtn.disabled = false;
  }
  function renderVisit() {
    const root = $("#visitView"); root.replaceChildren();
    const doors = h("input", { type: "text", maxlength: 120, value: visitDraft.doorsOpen, placeholder: "например: за 60 минут до начала матча" });
    doors.addEventListener("input", () => { visitDraft.doorsOpen = doors.value; markVisitDirty(); });

    const entBox = h("div");
    const renderEnt = () => {
      entBox.replaceChildren();
      visitDraft.entrances.forEach((e, i) => {
        const name = h("input", { type: "text", maxlength: 60, value: e.name, placeholder: "Название входа" });
        name.addEventListener("input", () => { e.name = name.value; markVisitDirty(); });
        const angle = h("input", { type: "number", min: 0, max: 359, value: e.angle, style: "width:90px" });
        angle.addEventListener("input", () => { e.angle = Number(angle.value); markVisitDirty(); });
        const secs = h("input", { type: "text", value: e.sectors.join(", "), placeholder: "A1, D4 или * для всех секторов" });
        secs.addEventListener("input", () => { e.sectors = secs.value.split(/[,;]+/).map(s => s.trim()).filter(Boolean); markVisitDirty(); });
        entBox.append(h("div", { class: "slide", style: "grid-template-columns:1fr 110px 1fr auto" },
          h("div", { class: "ctl" }, h("div", { class: "line" }, name), h("div", { class: "line" }, h("span", { class: "hint" }, "Положение, градусов:"), angle)),
          h("div", { class: "ctl" }, h("div", { class: "line" }, h("span", { class: "hint" }, "Сектора, которые ведёт этот вход:")), h("div", { class: "line" }, secs)),
          h("div", {}, h("button", { class: "btn sm danger", onclick: () => { visitDraft.entrances.splice(i, 1); markVisitDirty(); renderEnt(); } }, "Убрать"))));
      });
      if (visitDraft.entrances.length < 8) entBox.append(h("button", { class: "btn sm", onclick: () => { visitDraft.entrances.push({ name: "Новый вход", angle: 0, sectors: ["*"] }); markVisitDirty(); renderEnt(); } }, "+ Добавить вход"));
    };
    renderEnt();

    const contact = (key, label, max, ph) => {
      const inp = h("input", { type: "text", maxlength: max, value: visitDraft[key] || "", placeholder: ph });
      inp.addEventListener("input", () => { visitDraft[key] = inp.value; markVisitDirty(); });
      return field(label, inp);
    };
    const contactsCard = h("div", { class: "card" }, h("h3", {}, "Арена и поддержка на билете"),
      h("p", { class: "hint" }, "Печатается на PDF-билете и показывается на страницах билета и заказа."),
      contact("venueName", "Название арены", 80, "Спорткомплекс «Абай Арена»"), contact("address", "Адрес", 120, "микрорайон Карагайлы, 39, Семей"),
      contact("supportPhone", "Телефон поддержки", 30, "+7 700 000 00 00"), contact("supportEmail", "E-mail поддержки", 120, "tickets@fcsemey.kz"), contact("site", "Сайт", 80, "fcsemey.com"));
    const rules = h("textarea", { class: "vt", maxlength: 2000 }); rules.value = visitDraft.rules.join("\n");
    rules.addEventListener("input", () => { visitDraft.rules = rules.value.split("\n").map(s => s.trim()).filter(Boolean).slice(0, 12); markVisitDirty(); });

    visitMsg = h("span", { class: "msg" + (visitDirty ? " dirty" : "") }, visitDirty ? "Есть несохранённые изменения" : "Все изменения сохранены");
    visitSaveBtn = h("button", { class: "btn primary", disabled: !visitDirty, onclick: saveVisit }, "Сохранить");
    root.append(h("div", { class: "bview" },
      h("h2", {}, "Как пройти и что на матче"),
      h("p", { class: "hint" }, "Эти тексты видят покупатели на странице «Схема и как пройти» и в маршруте на своём билете. Названия входов и сектора задайте по своей арене: по ним маршрут подбирается для каждого места."),
      contactsCard,
      h("div", { class: "card" }, h("h3", {}, "Время"), field("Двери открываются", doors, "Текст после слов «Двери открываются»")),
      h("div", { class: "card" }, h("h3", {}, "Входы"), h("p", { class: "hint" }, "Положение входа: 0 — торец со стороны A, 180 — торец со стороны C (входы в торцах арены), 90 — сторона B, 270 — сторона D. Сектора через запятую; * — вход для всех секторов. Если для сектора нет входа, маршрут покажет все входы."), entBox),
      h("div", { class: "card" }, h("h3", {}, "Правила"), field("Правила, по одному в строке", rules, "До 12 пунктов")),
      h("div", { class: "card" }, h("h3", {}, "Что будет на матче"), h("p", { class: "hint" }, "Активности задаются у каждого матча отдельно: Матчи → вкладка «Активности», там их можно перетаскивать по схеме.")),
      h("div", { class: "savebar", style: "margin: 20px -24px -90px" }, visitMsg, visitSaveBtn)));
  }
  async function saveVisit() {
    visitSaveBtn.disabled = true;
    try {
      visitDraft = (await api("/api/admin/visit", { method: "PUT", body: JSON.stringify({ visit: visitDraft }) })).visit; visitDirty = false;
      renderVisit(); toast("Сохранено. Страница «Как пройти» и маршруты на билетах обновятся");
    } catch (e) { visitSaveBtn.disabled = false; toast(errText(e), true); }
  }

  // ---------- описания VIP-лож ----------
  let vipDraft = null, vipDirty = false, vipSaveBtn = null, vipMsg = null;
  async function loadVip() {
    vipDraft = (await api("/api/admin/vip-info")).boxes; vipDirty = false;
    renderVip();
  }
  function markVipDirty() {
    vipDirty = true;
    if (vipMsg) { vipMsg.textContent = "Есть несохранённые изменения"; vipMsg.classList.add("dirty"); }
    if (vipSaveBtn) vipSaveBtn.disabled = false;
  }
  function photoList(b, key, label, hint) {
    const box = h("div");
    const render = () => {
      box.replaceChildren();
      const row = h("div", { class: "vph" });
      b[key].forEach((u, i) => {
        const move = d => { const j = i + d; if (j < 0 || j >= b[key].length) return; [b[key][i], b[key][j]] = [b[key][j], b[key][i]]; markVipDirty(); render(); };
        row.append(h("div", { class: "ph" }, h("img", { src: u, alt: "" }),
          h("div", { class: "acts" },
            h("button", { class: "btn sm", disabled: i === 0, onclick: () => move(-1), title: "Левее" }, "◀"),
            h("button", { class: "btn sm danger", onclick: () => { b[key].splice(i, 1); markVipDirty(); render(); }, title: "Убрать" }, "×"),
            h("button", { class: "btn sm", disabled: i === b[key].length - 1, onclick: () => move(1), title: "Правее" }, "▶"))));
      });
      box.append(row, b[key].length < 12 ? h("button", { class: "btn sm", onclick: () => pickFile(async f => {
        try { const up = await uploadImage(f, 1600, 1200); b[key].push(up.url); markVipDirty(); render(); } catch (e) { toast(errText(e), true); }
      }) }, "+ Добавить фото") : h("div", { class: "hint" }, "Максимум 12 фото"));
    };
    render();
    return h("div", { class: "f2", style: "margin-top:12px" }, h("span", {}, label), box, hint ? h("div", { class: "hint" }, hint) : null);
  }
  function renderVip() {
    const root = $("#vipView"); root.replaceChildren();
    const cards = ["VIP 1", "VIP 2", "VIP 3", "VIP 4"].map(name => {
      const b = vipDraft[name];
      const tag = h("input", { type: "text", maxlength: 30, value: b.tag, placeholder: "Например: С едой" });
      tag.addEventListener("input", () => { b.tag = tag.value; markVipDirty(); });
      const desc = h("textarea", { class: "vt", maxlength: 600 }); desc.value = b.description;
      desc.addEventListener("input", () => { b.description = desc.value; markVipDirty(); });
      const inc = h("textarea", { class: "vt", maxlength: 300 }); inc.value = b.included;
      inc.addEventListener("input", () => { b.included = inc.value; markVipDirty(); });
      const feat = h("textarea", { class: "vt", style: "min-height:110px" }); feat.value = b.features.join("\n");
      feat.addEventListener("input", () => { b.features = feat.value.split("\n").map(x => x.trim()).filter(Boolean).slice(0, 14); markVipDirty(); });
      return h("div", { class: "card" }, h("h3", {}, name),
        h("div", { class: "grid2" },
          field("Метка на карточке", tag, "Короткая подпись рядом с количеством гостей: «С едой», «С напитками» и т. п. Пусто — не показывать."),
          field("Что входит (фуршет, напитки)", inc)),
        field("Описание", desc),
        field("Удобства в ложе (по одному в строке, не больше 14)", feat),
        photoList(b, "photos", "Фото ложи", "Первое фото — главное, показывается на карточке. Фото сжимаются при загрузке."),
        photoList(b, "menuPhotos", "Фото еды и напитков", "Показываются в блоке «Что входит»."));
    });
    vipMsg = h("span", { class: "msg" + (vipDirty ? " dirty" : "") }, vipDirty ? "Есть несохранённые изменения" : "Все изменения сохранены");
    vipSaveBtn = h("button", { class: "btn primary", disabled: !vipDirty, onclick: saveVip }, "Сохранить");
    root.append(h("div", { class: "bview" },
      h("h2", {}, "Описание VIP-лож"),
      h("p", { class: "hint" }, "Фото, описание и удобства показываются покупателям в карточке ложи. Цены, число мест и режим продажи (по местам или целиком) задаются отдельно для каждого матча: Матчи → вкладка «VIP-ложи»."),
      ...cards,
      h("div", { class: "savebar", style: "margin: 20px -24px -90px" }, vipMsg, vipSaveBtn)));
  }
  async function saveVip() {
    vipSaveBtn.disabled = true;
    try {
      vipDraft = (await api("/api/admin/vip-info", { method: "PUT", body: JSON.stringify({ boxes: vipDraft }) })).boxes; vipDirty = false;
      renderVip(); toast("Сохранено. Покупатели увидят описания после обновления страницы");
    } catch (e) { vipSaveBtn.disabled = false; toast(errText(e), true); }
  }

  async function loadBoards() {
    boardsData = await api("/api/admin/boards");
    boardsDraft = boardsData.slides.map(s => ({ ...s, _k: ++keySeq })); boardsDirty = false;
    renderBoards();
  }
  function markBoardsDirty() {
    boardsDirty = true;
    if (boardsMsg) { boardsMsg.textContent = "Есть несохранённые изменения"; boardsMsg.classList.add("dirty"); }
    if (boardsSaveBtn) boardsSaveBtn.disabled = false;
  }
  const blankSlide = extra => ({ _k: ++keySeq, group: "club", enabled: true, duration: 5, name: "", ...extra });
  function addSlide(s) { boardsDraft.push(s); markBoardsDirty(); renderBoards(); }
  function addImageSlide(group) {
    pickFile(async f => {
      try {
        const up = await uploadImage(f, 1600, 400);
        addSlide(blankSlide({ kind: "image", group, imageId: up.id, imageUrl: up.url, fit: "contain", name: f.name.replace(/\.[^.]+$/, "").slice(0, 60) }));
      } catch (e) { toast(errText(e), true); }
    });
  }

  function renderBoards() {
    const root = $("#boardsView"); root.replaceChildren();
    cancelAnimationFrame(previewRaf);
    const canvas = h("canvas", { class: "pv", width: Boards.W, height: Boards.H });
    previewPlayer = new Boards.BoardPlayer(canvas);
    const rowRedraws = [];
    const redrawRows = () => rowRedraws.forEach(f => f());
    previewPlayer.setData({ slides: boardsDraft, nextMatch: boardsData.nextMatch, clubLogo: boardsData.clubLogo }).then(redrawRows);
    const edited = () => { markBoardsDirty(); previewPlayer.setSlides(boardsDraft).then(redrawRows); };
    const caption = h("div", { class: "hint", style: "margin-top:8px" }, "");

    const list = h("div");
    boardsDraft.forEach((s, i) => {
      const cv = h("canvas", { class: "rowpv", width: 480, height: 36 });
      rowRedraws.push(() => Boards.drawSlide(cv.getContext("2d"), s, previewPlayer.env, 0, 0, 480, 36));
      const nameIn = h("input", { type: "text", maxlength: 60, placeholder: "Название (видно только в админке)", value: s.name || "" });
      nameIn.addEventListener("input", () => { s.name = nameIn.value; markBoardsDirty(); });
      const line1 = [h("span", { class: "badge" + (s.group === "sponsor" && s.kind === "image" ? " sponsor" : "") }, KIND_LABEL(s)), nameIn];
      const line2 = [];
      if (s.kind === "text") {
        const t = h("input", { type: "text", maxlength: 120, placeholder: "Текст на борту", value: s.text || "" });
        t.addEventListener("input", () => { s.text = t.value; edited(); });
        line2.push(t);
      }
      if (s.kind === "match") {
        const sel = h("select", {}, h("option", { value: "ru" }, "Русский"), h("option", { value: "kk" }, "Қазақша")); sel.value = s.lang || "ru";
        sel.addEventListener("change", () => { s.lang = sel.value; edited(); });
        line2.push(h("span", { class: "hint" }, "Язык:"), sel);
      }
      if (s.kind === "image") {
        const grp = h("select", {}, h("option", { value: "sponsor" }, "Спонсор"), h("option", { value: "promo" }, "Баннер")); grp.value = s.group === "sponsor" ? "sponsor" : "promo";
        grp.addEventListener("change", () => { s.group = grp.value; markBoardsDirty(); renderBoards(); });
        const fit = h("select", {}, h("option", { value: "contain" }, "Вписать по центру"), h("option", { value: "cover" }, "Заполнить весь борт")); fit.value = s.fit || "contain";
        fit.addEventListener("change", () => { s.fit = fit.value; edited(); });
        line2.push(grp, fit, h("button", { class: "btn sm", onclick: () => pickFile(async f => {
          try { const up = await uploadImage(f, 1600, 400); s.imageId = up.id; s.imageUrl = up.url; markBoardsDirty(); await previewPlayer.setSlides(boardsDraft); renderBoards(); } catch (e) { toast(errText(e), true); }
        }) }, "Заменить картинку"));
      }
      const dur = h("input", { type: "number", min: 2, max: 60, value: s.duration });
      dur.addEventListener("input", () => { s.duration = Math.round(Number(dur.value)); markBoardsDirty(); });
      const en = h("input", { type: "checkbox", checked: s.enabled !== false });
      en.addEventListener("change", () => { s.enabled = en.checked; row.classList.toggle("off", !en.checked); edited(); });
      const move = d => { const j = i + d; if (j < 0 || j >= boardsDraft.length) return; [boardsDraft[i], boardsDraft[j]] = [boardsDraft[j], boardsDraft[i]]; markBoardsDirty(); renderBoards(); };
      const row = h("div", { class: "slide" + (s.enabled === false ? " off" : "") },
        h("div", { class: "updown" }, h("button", { class: "btn sm", disabled: i === 0, onclick: () => move(-1), title: "Выше" }, "▲"), h("button", { class: "btn sm", disabled: i === boardsDraft.length - 1, onclick: () => move(1), title: "Ниже" }, "▼")),
        cv,
        h("div", { class: "ctl" }, h("div", { class: "line" }, ...line1), line2.length ? h("div", { class: "line" }, ...line2) : null,
          h("div", { class: "line" }, h("span", { class: "hint" }, "Показывать, сек:"), dur, h("label", { class: "checkline", style: "margin:0 0 0 12px" }, en, "Включён"))),
        h("button", { class: "btn sm danger", onclick: () => { if (confirm("Удалить слайд?")) { boardsDraft.splice(i, 1); markBoardsDirty(); renderBoards(); } } }, "Удалить"));
      list.append(row);
    });
    if (!boardsDraft.length) list.append(h("p", { class: "hint" }, "Слайдов нет. Добавьте первый кнопками выше."));

    boardsMsg = h("span", { class: "msg" + (boardsDirty ? " dirty" : "") }, boardsDirty ? "Есть несохранённые изменения" : "Все изменения сохранены");
    boardsSaveBtn = h("button", { class: "btn primary", disabled: !boardsDirty, onclick: saveBoards }, "Сохранить");
    root.append(h("div", { class: "bview" },
      h("h2", {}, "Рекламные борты и спонсоры"),
      h("p", { class: "hint" }, "Ленты вокруг площадки показывают эти слайды по кругу. Порядок, длительность и список меняются здесь; картинки спонсоров загружаются файлом."),
      h("div", { class: "card" }, h("h3", {}, "Предпросмотр"), canvas, caption,
        boardsData.nextMatch ? null : h("div", { class: "hint" }, "Нет ближайшего матча «в продаже»: слайды «Следующий матч» покажут общий текст.")),
      h("div", { class: "tools" },
        h("button", { class: "btn sm", onclick: () => addSlide(blankSlide({ kind: "text", name: "Текст", text: "ВАШ ТЕКСТ" })) }, "+ Текст"),
        h("button", { class: "btn sm", onclick: () => addSlide(blankSlide({ kind: "match", name: "Следующий матч (рус)", lang: "ru" })) }, "+ Следующий матч (рус)"),
        h("button", { class: "btn sm", onclick: () => addSlide(blankSlide({ kind: "match", name: "Следующий матч (қаз)", lang: "kk" })) }, "+ Следующий матч (қаз)"),
        h("button", { class: "btn sm", onclick: () => addImageSlide("sponsor") }, "+ Спонсор (картинка)"),
        h("button", { class: "btn sm", onclick: () => addImageSlide("promo") }, "+ Баннер (картинка)")),
      list,
      h("div", { class: "savebar", style: "margin: 20px -24px -90px" }, boardsMsg, boardsSaveBtn)));

    let lastCaption = "";
    const loop = now => {
      if (view !== "boards") return;
      previewPlayer.tick(now);
      const c = previewPlayer.current();
      const text = c ? `Сейчас: «${c.name || KIND_LABEL(c)}» · слайд ${previewPlayer.index + 1} из ${previewPlayer.slides.length}` : "Нет включённых слайдов";
      if (text !== lastCaption) { caption.textContent = text; lastCaption = text; }
      previewRaf = requestAnimationFrame(loop);
    };
    previewRaf = requestAnimationFrame(loop);
  }

  async function saveBoards() {
    boardsSaveBtn.disabled = true;
    try {
      const slides = boardsDraft.map(({ _k, imageUrl, ...rest }) => rest);
      boardsData = await api("/api/admin/boards", { method: "PUT", body: JSON.stringify({ slides }) });
      boardsDraft = boardsData.slides.map(s => ({ ...s, _k: ++keySeq })); boardsDirty = false;
      renderBoards(); toast("Сохранено. Борты на сайте обновятся в течение минуты");
    } catch (e) { boardsSaveBtn.disabled = false; toast(errText(e), true); }
  }

  window.addEventListener("beforeunload", e => { if (dirty || boardsDirty || vipDirty || visitDirty) { e.preventDefault(); e.returnValue = ""; } });

  (async () => {
    try { await api("/api/admin/me"); await showApp(); } catch (_) { showLogin(); }
  })();
})();
