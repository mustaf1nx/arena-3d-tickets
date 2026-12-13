// Плейлист рекламных бортов вокруг площадки: слайды «следующий матч», текст и картинки (спонсоры, баннеры).
const crypto = require("crypto");
const { MEDIA_RE } = require("./store");

const KINDS = ["match", "text", "image"];
const GROUPS = ["club", "sponsor", "promo"];
const LANGS = ["ru", "kk"];
const FITS = ["cover", "contain"];
const newSlideId = () => "s_" + crypto.randomBytes(5).toString("hex");

function defaultBoards() {
  const mk = (kind, name, extra) => ({ id: newSlideId(), kind, group: "club", name, enabled: true, duration: 5, ...extra });
  return {
    slides: [
      mk("match", "Следующий матч (қазақша)", { lang: "kk" }),
      mk("text", "Билеты онлайн (қазақша)", { text: "БИЛЕТТЕР ОНЛАЙН САТЫЛЫМДА" }),
      mk("match", "Следующий матч (по-русски)", { lang: "ru" }),
      mk("text", "Билеты онлайн (по-русски)", { text: "БИЛЕТЫ В ПРОДАЖЕ ОНЛАЙН" }),
    ],
  };
}

// Проверка и нормализация плейлиста от админки. mediaHas(id) — есть ли такая картинка.
function cleanSlides(input, mediaHas) {
  const errors = [];
  const slides = [];
  if (!Array.isArray(input) || input.length > 40) return { errors: ["Слайдов должно быть не больше 40"], slides };
  const seen = new Set();
  input.forEach((s, i) => {
    const n = i + 1;
    if (!s || typeof s !== "object") { errors.push(`Слайд ${n}: неверные данные`); return; }
    if (!KINDS.includes(s.kind)) { errors.push(`Слайд ${n}: неизвестный тип`); return; }
    const duration = Number(s.duration);
    if (!Number.isInteger(duration) || duration < 2 || duration > 60) { errors.push(`Слайд ${n}: длительность от 2 до 60 секунд`); return; }
    let id = typeof s.id === "string" && /^s_[a-f0-9]{10}$/.test(s.id) && !seen.has(s.id) ? s.id : newSlideId();
    seen.add(id);
    const slide = {
      id, kind: s.kind, group: GROUPS.includes(s.group) ? s.group : "club",
      name: typeof s.name === "string" ? s.name.trim().slice(0, 60) : "", enabled: s.enabled !== false, duration,
    };
    if (s.kind === "match") slide.lang = LANGS.includes(s.lang) ? s.lang : "ru";
    if (s.kind === "text") {
      const text = typeof s.text === "string" ? s.text.trim() : "";
      if (text.length < 1 || text.length > 120) { errors.push(`Слайд ${n}: текст от 1 до 120 символов`); return; }
      slide.text = text;
    }
    if (s.kind === "image") {
      if (typeof s.imageId !== "string" || !MEDIA_RE.test(s.imageId) || !mediaHas(s.imageId)) { errors.push(`Слайд ${n}: картинка не загружена`); return; }
      slide.imageId = s.imageId;
      slide.fit = FITS.includes(s.fit) ? s.fit : "contain";
    }
    slides.push(slide);
  });
  return { errors, slides };
}

const withUrl = s => (s.imageId ? { ...s, imageUrl: "/media/" + s.imageId } : s);

module.exports = { defaultBoards, cleanSlides, withUrl };
