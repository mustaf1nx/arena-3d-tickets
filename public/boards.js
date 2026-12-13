// Рисование слайдов рекламных бортов и их ротация. Общий код для сайта (3D-арена) и предпросмотра в админке.
(function () {
  "use strict";
  const W = 1600, H = 120;   // формат ленты борта 40:3, как в видео заказчика
  const RU_MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
  const KK_MONTHS = ["қаңтарда", "ақпанда", "наурызда", "сәуірде", "мамырда", "маусымда", "шілдеде", "тамызда", "қыркүйекте", "қазанда", "қарашада", "желтоқсанда"];
  const KK_SUFFIX = { "00": "де", "05": "те", "10": "да", "15": "те", "20": "да", "25": "те", "30": "да", "35": "те", "40": "та", "45": "те", "50": "де", "55": "те" };

  const fontFace = new FontFace("BoardFont", "url(/fonts/Oswald.ttf)", { weight: "200 700" });
  const fontReady = fontFace.load().then(f => { document.fonts.add(f); return true; }).catch(() => false);
  const setFont = (ctx, size) => { ctx.font = `700 ${size}px "BoardFont", Oswald, Impact, "Arial Narrow", sans-serif`; };

  const imgCache = new Map();
  function loadImage(url) {
    if (!url) return Promise.resolve(null);
    let p = imgCache.get(url);
    if (!p) {
      p = new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = url; });
      imgCache.set(url, p);
    }
    return p;
  }

  function dateParts(iso) {
    const f = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
    const p = Object.fromEntries(f.formatToParts(new Date(iso)).map(x => [x.type, x.value]));
    const hh = p.hour === "24" ? "00" : String(p.hour).padStart(2, "0");
    return { day: Number(p.day), month: Number(p.month) - 1, hh, mm: String(p.minute).padStart(2, "0") };
  }
  function matchText(iso, lang) {
    const d = dateParts(iso);
    if (lang === "kk") return `КЕЛЕСІ ОЙЫН ${d.day} ${KK_MONTHS[d.month]} САҒАТ ${d.hh}:${d.mm}-${KK_SUFFIX[d.mm] || "де"}`.toUpperCase();
    return `СЛЕДУЮЩИЙ МАТЧ ${d.day} ${RU_MONTHS[d.month]} В ${d.hh}:${d.mm}`.toUpperCase();
  }

  function drawBackground(ctx) {
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, "#07196a"); g.addColorStop(0.35, "#1238b8"); g.addColorStop(0.7, "#1b4fe0"); g.addColorStop(1, "#0b2390");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const [x, w, a] of [[120, 60, 0.07], [330, 140, 0.05], [620, 50, 0.09], [900, 180, 0.06], [1180, 70, 0.08], [1420, 120, 0.05]]) {
      ctx.fillStyle = `rgba(150,190,255,${a})`;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + w, 0); ctx.lineTo(x + w - 70, H); ctx.lineTo(x - 70, H); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    const v = ctx.createLinearGradient(0, 0, 0, H);
    v.addColorStop(0, "rgba(0,0,30,.35)"); v.addColorStop(0.5, "rgba(0,0,30,0)"); v.addColorStop(1, "rgba(0,0,30,.4)");
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  }

  function fitSize(ctx, text, maxW, start) {
    let s = start;
    setFont(ctx, s);
    while (s > 24 && ctx.measureText(text).width > maxW) { s -= 2; setFont(ctx, s); }
    return s;
  }
  function baselineY(ctx) {
    const m = ctx.measureText("H");
    return H / 2 + (m.actualBoundingBoxAscent || 40) / 2;
  }

  function drawTextSlide(ctx, text) {
    text = text.toUpperCase();
    fitSize(ctx, text, W - 100, 92);
    ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.fillStyle = "#fff";
    ctx.fillText(text, W / 2, baselineY(ctx));
  }

  function drawMatchSlide(ctx, slide, env) {
    const nm = env.nextMatch;
    if (!nm) { drawTextSlide(ctx, slide.lang === "kk" ? "КЕЛЕСІ ОЙЫН" : "СЛЕДУЮЩИЙ МАТЧ"); return; }
    const text = matchText(nm.startsAt, slide.lang);
    const logo = 96, gap = 26, vs = "VS";
    const awayText = env.awayLogo ? "" : String(nm.away || "").toUpperCase();
    let size = 92, total = 0, tw = 0, vw = 0, aw = 0;
    for (;;) {
      setFont(ctx, size);
      tw = ctx.measureText(text).width; vw = ctx.measureText(vs).width; aw = awayText ? ctx.measureText(awayText).width : logo;
      total = tw + gap + (env.clubLogo ? logo + gap : 0) + vw + gap + aw;
      if (total <= W - 80 || size <= 30) break;
      size -= 2;
    }
    setFont(ctx, size);
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.fillStyle = "#fff";
    const y = baselineY(ctx);
    let x = (W - total) / 2;
    ctx.fillText(text, x, y); x += tw + gap;
    if (env.clubLogo) { ctx.drawImage(env.clubLogo, x, (H - logo) / 2, logo, logo); x += logo + gap; }
    ctx.fillText(vs, x, y); x += vw + gap;
    if (env.awayLogo) {
      const im = env.awayLogo, s = Math.min(logo / im.width, logo / im.height);
      ctx.drawImage(im, x + (logo - im.width * s) / 2, (H - im.height * s) / 2, im.width * s, im.height * s);
    } else ctx.fillText(awayText, x, y);
  }

  function drawImageSlide(ctx, slide, env) {
    const im = env.images.get(slide.imageId);
    if (!im) return;
    if (slide.fit === "cover") {
      const s = Math.max(W / im.width, H / im.height);
      ctx.drawImage(im, (W - im.width * s) / 2, (H - im.height * s) / 2, im.width * s, im.height * s);
    } else {
      const s = Math.min((W - 80) / im.width, (H - 16) / im.height);
      ctx.drawImage(im, (W - im.width * s) / 2, (H - im.height * s) / 2, im.width * s, im.height * s);
    }
  }

  // слайд рисуется в прямоугольник (dx, dy, dw, dh), по умолчанию на весь холст
  function drawSlide(ctx, slide, env, dx = 0, dy = 0, dw = W, dh = H) {
    ctx.save();
    ctx.translate(dx, dy); ctx.scale(dw / W, dh / H);
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    drawBackground(ctx);
    if (slide.kind === "text") drawTextSlide(ctx, slide.text || "");
    else if (slide.kind === "match") drawMatchSlide(ctx, slide, env);
    else if (slide.kind === "image") drawImageSlide(ctx, slide, env);
    ctx.restore();
  }

  class BoardPlayer {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext("2d");
      this.all = []; this.slides = [];
      this.env = { nextMatch: null, clubLogo: null, awayLogo: null, images: new Map() };
      this.index = 0; this.prev = -1; this.since = performance.now(); this.fadeAt = 0; this.fadeMs = 600; this.dirty = true;
    }
    // data: { slides, nextMatch, clubLogo }; грузит картинки и перезапускает показ
    async setData(data) {
      await fontReady;
      const env = this.env;
      env.nextMatch = data.nextMatch || null;
      if (data.clubLogo !== undefined) env.clubLogo = await loadImage(data.clubLogo);
      env.awayLogo = await loadImage(env.nextMatch && env.nextMatch.awayLogo);
      await this.setSlides(data.slides || []);
    }
    async setSlides(slides) {
      await fontReady;
      const env = this.env;
      await Promise.all(slides.filter(s => s.kind === "image" && s.imageUrl && !env.images.has(s.imageId)).map(async s => { env.images.set(s.imageId, await loadImage(s.imageUrl)); }));
      this.all = slides;
      const cur = this.slides[this.index];
      this.slides = slides.filter(s => s.enabled !== false && (s.kind !== "image" || env.images.get(s.imageId)));
      const at = cur ? this.slides.findIndex(s => s.id === cur.id) : -1;
      if (at >= 0) this.index = at; else { this.index = 0; this.since = performance.now(); }
      this.prev = -1; this.dirty = true;
    }
    current() { return this.slides[this.index] || null; }
    progress(now) { const c = this.current(); return c ? Math.min(1, (now - this.since) / (c.duration * 1000)) : 0; }
    // возвращает true, если холст изменился
    tick(now) {
      const n = this.slides.length, ctx = this.ctx;
      if (!n) {
        if (!this.dirty) return false;
        drawBackground(ctx); this.dirty = false; return true;
      }
      let cur = this.slides[this.index];
      if (n > 1 && now - this.since >= cur.duration * 1000) {
        this.prev = this.index; this.index = (this.index + 1) % n; this.since = now; this.fadeAt = now; cur = this.slides[this.index]; this.dirty = true;
      }
      const fading = this.prev >= 0 && this.slides[this.prev] && now - this.fadeAt < this.fadeMs;
      if (fading) {
        drawSlide(ctx, this.slides[this.prev], this.env);
        ctx.globalAlpha = (now - this.fadeAt) / this.fadeMs;
        drawSlide(ctx, cur, this.env);
        ctx.globalAlpha = 1;
        return true;
      }
      if (this.dirty || this.prev >= 0) { drawSlide(ctx, cur, this.env); this.prev = -1; this.dirty = false; return true; }
      return false;
    }
  }

  window.Boards = { W, H, fontReady, loadImage, drawSlide, drawBackground, matchText, BoardPlayer, setFont };
})();
