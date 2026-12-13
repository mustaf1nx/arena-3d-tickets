// Описания VIP-лож: фото, подпись, список удобств, что входит. Общие для всех матчей (цены и режим продажи заданы в матче).
const { MEDIA_RE } = require("./store");

const NAMES = ["VIP 1", "VIP 2", "VIP 3", "VIP 4"];
const PHOTO_RE = /^\/vip\/[a-z0-9-]{1,40}\.jpg$/;
const MEDIA_URL_RE = /^\/media\/([a-f0-9]{16}\.(?:png|jpg|webp))$/;

function defaultInfo() {
  const v = n => Array.from({ length: n[1] }, (_, k) => `/vip/${n[0]}-${k + 1}.jpg`);
  const food = ["/vip/food-1.jpg", "/vip/food-2.jpg", "/vip/food-3.jpg", "/vip/food-4.jpg", "/vip/food-5.jpg", "/vip/food-6.jpg"];
  const base = ["Кондиционер", "Панорамный вид на арену", "Плотные шторы"];
  return {
    "VIP 1": {
      tag: "", photos: v(["vip1", 5]), menuPhotos: [], included: "",
      description: "Ложа в тёмных тонах: длинный стол для переговоров, диваны, барные столы и ТВ-панель на стене.",
      features: ["Длинный стол", "Диваны", "Барные столы", "ТВ-панель", ...base],
    },
    "VIP 2": {
      tag: "С едой", photos: v(["vip2", 2]), menuPhotos: food,
      included: "Фуршет: закуски, фрукты и десерты, вода.",
      description: "Ложа с синей акцентной стеной: стол из массива дерева, мягкие кресла, диван и барная стойка у окна с видом на арену.",
      features: ["Стол из массива", "Мягкие кресла", "Диван", "Барная стойка у окна", "ТВ-панель", ...base],
    },
    "VIP 3": {
      tag: "С едой", photos: v(["vip3", 3]), menuPhotos: food,
      included: "Фуршет: закуски, фрукты и десерты, вода.",
      description: "Просторная ложа в серых тонах с длинным столом для всей компании, мягкими креслами, диваном и барной стойкой у окна.",
      features: ["Длинный стол на компанию", "Мягкие кресла", "Диван", "Барная стойка у окна", "ТВ-панель", ...base],
    },
    "VIP 4": {
      tag: "С напитками", photos: v(["vip4", 3]), menuPhotos: ["/vip/drinks-1.jpg"],
      included: "Напитки: вода и прохладительные напитки.",
      description: "Ложа с синей акцентной стеной и кирпичной отделкой: большой стол, синие кресла и барная стойка у окна с видом на арену.",
      features: ["Большой стол", "Синие кресла", "Барная стойка у окна", "ТВ-панель", "Шкаф для вещей", ...base],
    },
  };
}

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// Проверка списка адресов картинок: свои файлы /vip/... или загруженные /media/...
function cleanPhotos(list, mediaHas, label, errors) {
  if (list === undefined) return null;
  if (!Array.isArray(list) || list.length > 12) { errors.push(`${label}: не больше 12 фото`); return null; }
  const out = [];
  for (const u of list) {
    const mm = typeof u === "string" && MEDIA_URL_RE.exec(u);
    if (typeof u === "string" && PHOTO_RE.test(u)) out.push(u);
    else if (mm && MEDIA_RE.test(mm[1]) && mediaHas(mm[1])) out.push(u);
    else { errors.push(`${label}: фото не найдено`); return null; }
  }
  return out;
}

function cleanInfo(input, current, mediaHas) {
  const errors = [];
  const out = JSON.parse(JSON.stringify(current));
  if (!input || typeof input !== "object" || Array.isArray(input)) return { errors: ["Нет данных"], info: out };
  for (const [name, x] of Object.entries(input)) {
    if (!NAMES.includes(name) || !x || typeof x !== "object") { errors.push("Неизвестная ложа"); continue; }
    const o = out[name];
    if (x.tag !== undefined) o.tag = str(x.tag, 30);
    if (x.description !== undefined) o.description = str(x.description, 600);
    if (x.included !== undefined) o.included = str(x.included, 300);
    if (x.features !== undefined) {
      if (!Array.isArray(x.features) || x.features.length > 14) errors.push(`${name}: удобств не больше 14`);
      else o.features = x.features.map(f => str(f, 60)).filter(Boolean);
    }
    const p = cleanPhotos(x.photos, mediaHas, `${name}`, errors);
    if (p) o.photos = p;
    const mp = cleanPhotos(x.menuPhotos, mediaHas, `${name} (меню)`, errors);
    if (mp) o.menuPhotos = mp;
  }
  return { errors, info: out };
}

function mediaIdsOf(info) {
  const ids = [];
  for (const b of Object.values(info || {})) for (const u of [...(b.photos || []), ...(b.menuPhotos || [])]) { const mm = MEDIA_URL_RE.exec(u); if (mm) ids.push(mm[1]); }
  return ids;
}

module.exports = { NAMES, defaultInfo, cleanInfo, mediaIdsOf };
