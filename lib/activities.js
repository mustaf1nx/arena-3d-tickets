// Активности вокруг трибун на матч: у каждого матча свой список и свои места на схеме.
// Координаты x, z — метры схемы: +x сторона A, −x сторона C, +z сторона B, −z сторона D (центр поля 0, 0).

const KINDS = {
  stand: "Стол или стойка", shop: "Фаншоп", giveaway: "Раздача", trophy: "Трофеи", car: "Автомобиль",
  drinks: "Напитки", photo: "Фотозона", music: "Музыка", orchestra: "Оркестр", tree: "Ёлка",
  jump: "Аттракцион", kicker: "Настольный футбол", games: "Игровая зона", cornhole: "Cornhole",
  board: "Доска или плакаты", military: "Палатка", pitch: "Мини-поле", food: "Фудкорт",
};

const GUESS = [
  [/фудкорт|еда|кафе|буфет|фастфуд/i, "food"], [/трофе|кубок/i, "trophy"], [/фаншоп|магазин|атрибут/i, "shop"],
  [/трещот|раздач/i, "giveaway"], [/haval|автомоб|машин/i, "car"], [/доск|плакат|раскрас/i, "board"],
  [/напит|tassay|(^|[\s(])(вода|соки?)([\s),]|$)/i, "drinks"],
  [/ёлк|елк/i, "tree"], [/фото/i, "photo"], [/оркестр/i, "orchestra"], [/музык|dj|сцен/i, "music"],
  [/прыж|батут|аттракц/i, "jump"], [/настольн|кикер/i, "kicker"], [/red ?bull|playstation|\bps\b|игров|консол/i, "games"],
  [/cornhole|корнхол/i, "cornhole"], [/военн|палатк/i, "military"],
  [/поле/i, "pitch"],
];
const guessKind = title => (GUESS.find(([re]) => re.test(title || "")) || [null, "stand"])[1];

// [номер, название, этаж, x, z]; 1 этаж — по карте активностей 1 этажа, 2 этаж — по плану «2 этаж.pdf»
const SEED = [
  [1, "Зона трофеев", 1, -40.0, 12.2], [2, "Фаншоп (мобильная точка)", 1, -38.4, -18.1], [3, "Раздача трещоток", 1, -40.3, -7.4],
  [4, "Автомобиль Haval", 1, -34.9, -23.0], [5, "Раздача трещоток", 1, 41.5, -8.8], [7, "Фаншоп (мобильная точка)", 1, 36.5, -21.8],
  [8, "Напитки Tassay", 1, 42.5, 8.4], [9, "Новогодняя фотозона", 1, -35.3, 22.3], [10, "Музыка на входе", 1, -42.5, 2.4],
  [11, "Оркестр", 1, 12.1, -33.5], [12, "Автограф-сессия и ёлка с пожеланиями детей", 1, 28.5, -30.5], [13, "Фоторамка", 1, 40.5, -15.5],
  [26, "Прыжок Дедезиньо", 1, 20.5, -33.5],
  [14, "Настольный футбол", 2, 38.8, -16.5], [15, "Фаншоп (основная точка)", 2, 39.0, 13.2], [16, "Бесплатное нанесение на форму", 2, 41.5, 10.0],
  [17, "Зона плакатов и раскрасок", 2, 42.0, 5.5], [18, "Аквагрим и покраска волос", 2, 40.8, -12.0], [19, "Red Bull / PS Zone", 2, -1.0, -37.0],
  [20, "Cornhole", 2, -37.4, -15.5], [21, "Аквагрим и покраска волос", 2, -41.7, -10.5], [22, "Фаншоп (мобильная точка)", 2, -41.8, -4.5],
  [23, "Доска с пожеланиями", 2, -41.0, 1.0], [24, "Зона плакатов", 2, -41.0, 8.8], [25, "Военные", 2, -39.0, 15.0],
  [27, "Фотобудка AYA", 2, 42.6, -6.5], [28, "Футбольное поле", 2, 2.0, 43.5], [30, "Фудкорт", 2, -33.0, -29.0],
];

const defaultActivities = () => SEED.map(([num, title, level, x, z]) => ({ num, title, text: "", level, kind: guessKind(title), x, z, rot: 0 }));

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// Проверка списка активностей матча. Возвращает { errors, list }.
function cleanActivities(input) {
  const errors = [];
  if (!Array.isArray(input) || input.length > 60) return { errors: ["Активностей не больше 60"], list: [] };
  const list = [], used = new Set();
  for (const a of input) {
    const title = str(a && a.title, 60);
    if (!title) continue;
    const num = Number(a.num);
    if (!Number.isInteger(num) || num < 1 || num > 99) { errors.push(`${title}: номер от 1 до 99`); break; }
    if (used.has(num)) { errors.push(`Номер ${num} уже занят`); break; }
    const x = Number(a.x), z = Number(a.z);
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > 70 || Math.abs(z) > 70) { errors.push(`${title}: точка за пределами схемы`); break; }
    const rot = Number(a.rot) || 0;
    used.add(num);
    list.push({
      num, title, text: str(a.text, 200), level: Number(a.level) === 2 ? 2 : 1,
      kind: Object.prototype.hasOwnProperty.call(KINDS, a.kind) ? a.kind : guessKind(title),
      x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, rot: ((Math.round(rot) % 360) + 360) % 360,
    });
  }
  return { errors, list };
}

module.exports = { KINDS, guessKind, defaultActivities, cleanActivities };
