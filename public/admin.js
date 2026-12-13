(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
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
      tiers: m.tiers.map(t => ({ ...t })), sectorPrices: { ...m.sectorPrices },
    };
  }
  const payload = () => ({
    title: draft.title, home: draft.home, away: draft.away, venue: draft.venue, startsAt: draft.startsAt, status: draft.status,
    demoFill: draft.demoFill, maxSeatsPerOrder: draft.maxSeatsPerOrder, closedSectors: [...draft.closed],
    tiers: draft.tiers, sectorPrices: draft.sectorPrices,
  });
  function markDirty() {
    dirty = true;
    if (saveMsg) { saveMsg.textContent = "Есть несохранённые изменения"; saveMsg.classList.add("dirty"); }
    if (saveBtn) saveBtn.disabled = false;
  }
  function selectMatch(id) {
    if (dirty && !confirm("Несохранённые изменения будут потеряны. Продолжить?")) return;
    current = id; draft = makeDraft(matchById(id)); dirty = false; render(); renderList();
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
        stat(st.orders, "Заказов"),
        st.soldDemo ? stat(st.soldDemo, "Демо-места (условно проданные)") : null),
      h("div", { class: "tabs" }, ...[["main", "Основное"], ["prices", "Секторы и цены"], ["orders", "Заказы"]].map(([k, label]) =>
        h("button", { class: "tab" + (tab === k ? " active" : ""), onclick: () => { tab = k; render(); } }, label))));
    if (tab === "main") main.append(mainTab());
    else if (tab === "prices") main.append(pricesTab());
    else main.append(ordersTab());
    if (tab !== "orders") {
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
    return h("div", { class: "card" }, h("h3", {}, "Матч"), h("div", { class: "grid2" },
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
      field("Демо-заполнение, %", bound(h("input", { type: "number", min: 0, max: 80, step: 5, value: Math.round(draft.demoFill * 100) }), v => (draft.demoFill = Number(v) / 100)),
        "Условно «проданные» места для показа трибун с публикой. Они реально недоступны для покупки. Для боевых продаж поставьте 0.")));
  }

  // ---------- вкладка «Секторы и цены» ----------
  function priceForRow(sector, row) {
    const o = draft.sectorPrices[sector];
    if (Number.isInteger(o)) return o;
    for (const t of draft.tiers) if (row <= t.maxRow) return t.price;
    return draft.tiers[draft.tiers.length - 1].price;
  }
  function rangeText(sec) {
    let lo = Infinity, hi = -Infinity;
    for (let r = sec.rowMin; r <= sec.rowMax; r++) { const p = priceForRow(sec.name, r); lo = Math.min(lo, p); hi = Math.max(hi, p); }
    return lo === hi ? money(lo) : `${money(lo)} – ${money(hi)}`;
  }
  function refreshRanges() { for (const [name, cell] of rangeCells) cell.textContent = rangeText(meta.sectors.find(s => s.name === name)); }

  function tiersCard() {
    const body = h("tbody");
    draft.tiers.forEach((t, idx) => {
      const last = idx === draft.tiers.length - 1;
      body.append(h("tr", {},
        h("td", {}, bound(h("input", { type: "text", maxlength: 40, value: t.label }), v => (t.label = v))),
        h("td", {}, last ? "и далее" : bound(h("input", { type: "number", min: 1, max: 98, value: t.maxRow }), v => { t.maxRow = Number(v); refreshRanges(); })),
        h("td", {}, bound(h("input", { type: "number", min: 0, step: 500, value: t.price }), v => { t.price = Math.round(Number(v)); refreshRanges(); })),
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
      h("div", { class: "hint" }, "Цена зависит от ряда. Для всего сектора можно задать фиксированную цену ниже, она важнее тарифа."));
  }

  function pricesTab() {
    const wrap = h("div");
    wrap.append(tiersCard());

    const sectors = meta.sectors, soldBy = (matchById(current).stats.bySector) || {};
    const groupSel = h("select", {}, h("option", { value: "all" }, "Все секторы"), h("option", { value: "lower" }, "Нижний ярус"), h("option", { value: "upper" }, "Верхний ярус"));
    const fixedIn = h("input", { type: "number", min: 0, step: 500, placeholder: "цена, ₸", style: "width:120px" });
    const pick = () => sectors.filter(s => groupSel.value === "all" || s.tier === groupSel.value);
    const tools = h("div", { class: "tools" },
      groupSel,
      h("button", { class: "btn sm", onclick: () => { pick().forEach(s => draft.closed.delete(s.name)); markDirty(); render(); } }, "Открыть"),
      h("button", { class: "btn sm", onclick: () => { pick().forEach(s => draft.closed.add(s.name)); markDirty(); render(); } }, "Закрыть"),
      h("span", { class: "hint" }, "·"),
      fixedIn,
      h("button", { class: "btn sm", onclick: () => {
        const v = Math.round(Number(fixedIn.value));
        if (!fixedIn.value || !(v >= 0)) { toast("Введите цену", true); return; }
        pick().forEach(s => (draft.sectorPrices[s.name] = v)); markDirty(); render();
      } }, "Задать фикс. цену"),
      h("button", { class: "btn sm", onclick: () => { pick().forEach(s => delete draft.sectorPrices[s.name]); markDirty(); render(); } }, "Вернуть тариф"));

    const body = h("tbody");
    for (const sec of sectors) {
      const closed = draft.closed.has(sec.name);
      const cell = h("td", {}, rangeText(sec));
      rangeCells.set(sec.name, cell);
      const chk = h("input", { type: "checkbox", checked: !closed });
      const row = h("tr", { class: closed ? "off" : "" });
      chk.addEventListener("change", () => { if (chk.checked) draft.closed.delete(sec.name); else draft.closed.add(sec.name); row.className = chk.checked ? "" : "off"; markDirty(); });
      const fix = h("input", { type: "number", min: 0, step: 500, placeholder: "по тарифу", value: Number.isInteger(draft.sectorPrices[sec.name]) ? draft.sectorPrices[sec.name] : "" });
      fix.addEventListener("input", () => {
        if (fix.value === "") delete draft.sectorPrices[sec.name]; else draft.sectorPrices[sec.name] = Math.round(Number(fix.value));
        cell.textContent = rangeText(sec); markDirty();
      });
      row.append(h("td", {}, h("b", {}, sec.name)), h("td", {}, sec.tier === "lower" ? "Нижний" : "Верхний"), h("td", {}, `${sec.rowMin}–${sec.rowMax}`),
        h("td", {}, sec.sellable), h("td", {}, soldBy[sec.name] || 0), h("td", {}, chk), h("td", {}, fix), cell);
      body.append(row);
    }
    wrap.append(h("div", { class: "card" }, h("h3", {}, "Секторы"),
      h("div", { class: "hint", style: "margin-bottom:8px" }, "Снимите галочку «В продаже», чтобы закрыть сектор для этого матча. Уже купленные билеты остаются действительными."),
      tools,
      h("table", {}, h("thead", {}, h("tr", {}, ...["Сектор", "Ярус", "Ряды", "Мест", "Продано", "В продаже", "Фикс. цена, ₸", "Цена"].map(x => h("th", {}, x)))), body)));
    return wrap;
  }

  // ---------- вкладка «Заказы» ----------
  function ordersTab() {
    const box = h("div", { class: "card" }, h("h3", {}, "Заказы"), h("p", { class: "hint" }, "Загрузка…"));
    api(`/api/admin/orders?matchId=${encodeURIComponent(current)}`).then(({ orders }) => {
      box.replaceChildren(h("h3", {}, "Заказы"),
        h("div", { class: "tools" }, h("a", { class: "btn sm", href: `/api/admin/orders.csv?matchId=${encodeURIComponent(current)}`, style: "text-decoration:none" }, "Скачать CSV")));
      if (!orders.length) { box.append(h("p", { class: "hint" }, "Заказов пока нет")); return; }
      const body = h("tbody");
      for (const o of orders) {
        body.append(h("tr", { class: o.status === "cancelled" ? "off" : "" },
          h("td", {}, h("b", {}, o.id)), h("td", {}, fmtDT(o.createdAt)), h("td", {}, o.name), h("td", {}, o.phone, o.email ? h("div", { class: "hint" }, o.email) : null),
          h("td", {}, o.seatsText), h("td", {}, money(o.total)), h("td", {}, o.status === "cancelled" ? "Отменён" : "Оплачен (демо)"),
          h("td", {}, o.status === "cancelled" ? null : h("button", { class: "btn sm danger", onclick: async () => {
            if (!confirm(`Отменить заказ ${o.id}? Места вернутся в продажу.`)) return;
            try { await api(`/api/admin/orders/${o.id}/cancel`, { method: "POST", body: "{}" }); await loadMatches(); renderList(); render(); toast("Заказ отменён, места свободны"); }
            catch (e) { toast(errText(e), true); }
          } }, "Отменить"))));
      }
      box.append(h("table", {}, h("thead", {}, h("tr", {}, ...["Заказ", "Время", "Покупатель", "Контакты", "Места", "Сумма", "Статус", ""].map(x => h("th", {}, x)))), body));
    }).catch(e => { if (e.message !== "unauthorized") box.replaceChildren(h("p", { class: "hint" }, "Не удалось загрузить заказы")); });
    return box;
  }

  window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

  (async () => {
    try { await api("/api/admin/me"); await showApp(); } catch (_) { showLogin(); }
  })();
})();
