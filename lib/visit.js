// «Как пройти»: входы, правила, время открытия дверей и активности на матче. Редактируется в админке.
// Маршрут до места собирается по тексту билета: сектор, ряд, место или VIP-ложа.

const VIP_SECTOR = { "VIP 1": "D4", "VIP 2": "D2", "VIP 3": "D6", "VIP 4": "B6" };   // ложи стоят над этими секторами верхнего яруса
const SEAT_RE = /^Сектор (\S+) · ряд (\d+) · место (\d+)$/;
const VIP_RE = /^(VIP \d) · (?:место (\d+)|ложа целиком · гость (\d+) из (\d+))$/;

// Активности вокруг трибун: [номер, название, этаж, угол на кольце в градусах].
// Углы и этажи сняты с карт «Карта активностей • 1 этаж» и «• 2 этаж»: 0° — сторона A (верх карты), 90° — сторона B (справа).
const ACTIVITY_SEED = [
  [1, "Зона трофеев", 1, 158], [2, "Фаншоп (мобильная точка)", 1, 209], [3, "Раздача трещоток", 1, 190],
  [4, "Автомобиль Haval", 1, 219], [5, "Раздача трещоток", 1, 351], [7, "Фаншоп (мобильная точка)", 1, 334],
  [8, "Напитки Tassay", 1, 14], [9, "Новогодняя фотозона", 1, 139], [10, "Музыка на входе", 1, 173],
  [11, "Оркестр", 1, 299], [12, "Автограф-сессия и ёлка с пожеланиями детей", 1, 317], [13, "Фоторамка", 1, 339],
  [26, "Прыжок Дедезиньо", 1, 318],
  [14, "Настольный футбол", 2, 335], [15, "Фаншоп (основная точка)", 2, 32], [16, "Бесплатное нанесение на форму", 2, 20],
  [17, "Зона плакатов и раскрасок", 2, 9], [18, "Аквагрим и покраска волос", 2, 347], [19, "Red Bull / PS Zone", 2, 277],
  [20, "Cornhole", 2, 214], [21, "Аквагрим и покраска волос", 2, 199], [22, "Фаншоп (мобильная точка)", 2, 186],
  [23, "Доска с пожеланиями", 2, 171], [24, "Зона плакатов", 2, 160], [25, "Военные", 2, 150],
  [27, "Фотобудка AYA", 2, 358], [28, "Футбольное поле", 2, 80],
];

function defaultVisit() {
  return {
    doorsOpen: "за 60 минут до начала матча",
    entrances: [
      { name: "Главный вход", angle: 90, sectors: ["*"] },
    ],
    rules: [
      "Вход по билету: QR-код на телефоне или распечатка",
      "Нельзя проносить алкоголь, пиротехнику, стеклянную тару и оружие",
    ],
    activities: ACTIVITY_SEED.map(([num, title, level, angle]) => ({ num, title, text: "", level, angle, dist: 0.95 })),
  };
}

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// Возвращает { errors, visit }. allowed — список допустимых названий секторов и лож (для входов).
function cleanVisit(input, current, allowed) {
  const errors = [];
  const out = JSON.parse(JSON.stringify(current));
  if (!input || typeof input !== "object" || Array.isArray(input)) return { errors: ["Нет данных"], visit: out };

  if (input.doorsOpen !== undefined) out.doorsOpen = str(input.doorsOpen, 120);

  if (input.entrances !== undefined) {
    if (!Array.isArray(input.entrances) || input.entrances.length > 8) errors.push("Входов не больше 8");
    else {
      const list = [];
      for (const e of input.entrances) {
        const name = str(e && e.name, 60);
        const angle = Number(e && e.angle);
        if (!name) { errors.push("У каждого входа должно быть название"); break; }
        if (!Number.isFinite(angle) || angle < 0 || angle > 359) { errors.push(`${name}: положение от 0 до 359 градусов`); break; }
        const tokens = Array.isArray(e.sectors) ? e.sectors : String(e.sectors || "").split(/[,;]+/);
        const sectors = [...new Set(tokens.map(x => String(x).trim().toUpperCase()).filter(Boolean))];
        const bad = sectors.filter(x => x !== "*" && !allowed.includes(x));
        if (bad.length) { errors.push(`${name}: нет секторов ${bad.join(", ")}`); break; }
        list.push({ name, angle: Math.round(angle), sectors: sectors.length ? sectors : ["*"] });
      }
      if (!errors.length) out.entrances = list;
    }
  }

  if (input.rules !== undefined) {
    if (!Array.isArray(input.rules) || input.rules.length > 12) errors.push("Правил не больше 12");
    else out.rules = input.rules.map(r => str(r, 160)).filter(Boolean);
  }

  if (input.activities !== undefined) {
    if (!Array.isArray(input.activities) || input.activities.length > 60) errors.push("Активностей не больше 60");
    else {
      const list = [], used = new Set();
      for (const a of input.activities) {
        const title = str(a && a.title, 60);
        if (!title) continue;
        let num = Number(a && a.num);
        if (!Number.isInteger(num) || num < 1 || num > 99) { num = 1; while (used.has(num)) num++; }
        if (used.has(num)) { errors.push(`Номер ${num} уже занят`); break; }
        used.add(num);
        const raw = a && a.angle;
        const angle = raw === null || raw === undefined || raw === "" ? null : Number(raw);
        if (angle !== null && (!Number.isFinite(angle) || angle < 0 || angle > 359)) { errors.push(`${title}: положение от 0 до 359 градусов`); break; }
        const dist = Number(a && a.dist);
        list.push({ num, title, text: str(a && a.text, 200), angle: angle === null ? null : Math.round(angle),
          level: a && Number(a.level) === 2 ? 2 : 1, dist: Number.isFinite(dist) ? Math.min(1, Math.max(0.2, dist)) : 0.95 });
      }
      if (!errors.length) out.activities = list;
    }
  }

  return { errors, visit: out };
}

function entrancesFor(visit, sector) {
  const list = visit.entrances || [];
  const direct = list.filter(e => e.sectors.includes("*") || e.sectors.includes(sector));
  return direct.length ? direct : list;
}

// Шаги маршрута по тексту билета. tierOf(sector) -> "lower" | "upper".
function routeFor(visit, label, tierOf) {
  const steps = [];
  const seat = SEAT_RE.exec(label || ""), vip = VIP_RE.exec(label || "");
  const entranceLine = sector => {
    const ent = entrancesFor(visit, sector);
    if (ent.length) steps.push(`Вход: ${ent.map(e => e.name).join(" или ")}.`);
  };
  if (seat) {
    const [, sector, row, place] = seat;
    entranceLine(sector);
    steps.push(tierOf(sector) === "lower"
      ? `Пройдите на нижний ярус к сектору ${sector}.`
      : `Поднимитесь на верхний ярус к сектору ${sector}.`);
    steps.push(`Ряд ${row}, место ${place}. Номера рядов и мест написаны на табличках сектора.`);
  } else if (vip) {
    const [, box, place, guest, total] = vip;
    entranceLine(VIP_SECTOR[box] || "*");
    const above = VIP_SECTOR[box] ? `, над сектором ${VIP_SECTOR[box]}` : "";
    steps.push(`Ложа ${box} на верхнем ярусе${above}.`);
    if (place) steps.push(`Место ${place} в ложе.`);
    if (guest) steps.push(`Гость ${guest} из ${total} в ложе ${box}.`);
  }
  return steps;
}

module.exports = { defaultVisit, cleanVisit, routeFor, VIP_SECTOR };
