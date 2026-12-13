// «Как пройти»: входы, правила, время открытия дверей и активности на матче. Редактируется в админке.
// Маршрут до места собирается по тексту билета: сектор, ряд, место или VIP-ложа.

const VIP_SECTOR = { "VIP 1": "D4", "VIP 2": "D2", "VIP 3": "D6", "VIP 4": "B6" };   // ложи стоят над этими секторами верхнего яруса
const SEAT_RE = /^Сектор (\S+) · ряд (\d+) · место (\d+)$/;
const VIP_RE = /^(VIP \d) · (?:место (\d+)|ложа целиком · гость (\d+) из (\d+))$/;

// Активности вокруг трибун из плана Абай Арены (номер, название, точка на плане; центр поля 1147, 810).
// На схеме каждая точка ставится по направлению от центра: угол считается по этим координатам.
const ACTIVITY_SEED = [
  [1, "Зона трофеев", 1265, 1165], [2, "Фаншоп (мобильная точка)", 1010, 1070], [3, "Раздача трещоток", 1065, 1178],
  [4, "Автомобиль Haval", 955, 1092], [5, "Раздача трещоток", 1055, 447], [7, "Фаншоп (мобильная точка)", 992, 513],
  [8, "Напитки Tassay", 1243, 445], [9, "Новогодняя фотозона", 1357, 1068], [10, "Музыка на входе", 1150, 1108],
  [11, "Оркестр", 825, 660], [12, "Автограф-сессия и ёлка с пожеланиями детей", 858, 578], [13, "Фоторамка", 1015, 462],
  [26, "Прыжок Дедезиньо", 888, 606],
  [14, "Настольный футбол", 1008, 440], [15, "Фаншоп (основная точка)", 1285, 452], [16, "Бесплатное нанесение на форму", 1245, 425],
  [17, "Зона плакатов и раскрасок", 1200, 418], [18, "Аквагрим и покраска волос", 1045, 425], [19, "Red Bull / PS Zone", 822, 838],
  [20, "Cornhole", 1000, 1176], [21, "Аквагрим и покраска волос", 1052, 1190], [22, "Фаншоп (мобильная точка)", 1125, 1190],
  [23, "Доска с пожеланиями", 1152, 1180], [24, "Зона плакатов", 1213, 1198], [25, "Военные", 1290, 1168],
  [27, "Фотобудка AYA", 1073, 420], [28, "Футбольное поле", 1487, 807],
];
const angleOf = (x, y) => Math.round((Math.atan2(y - 810, x - 1147) * 180 / Math.PI + 360) % 360);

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
    activities: ACTIVITY_SEED.map(([num, title, x, y]) => ({ num, title, text: "", angle: angleOf(x, y) })),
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
        list.push({ num, title, text: str(a && a.text, 200), angle: angle === null ? null : Math.round(angle) });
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
