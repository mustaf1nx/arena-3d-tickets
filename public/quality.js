// Уровень качества под устройство. «Высокий» — как раньше (мощные ПК), «средний» и «слабый» — та же сцена,
// но дешевле: меньше пикселей, проще тени и зрители. Плюс авто-понижение, если кадры тормозят.
// Принудительно: ?q=high | ?q=mid | ?q=low (тогда авто-понижение выключено).
// Без видеокарты (программный WebGL) сцена идёт на слабом уровне, иначе она не успевает построиться.
(function () {
  "use strict";
  const forced = new URLSearchParams(location.search).get("q");
  const mem = navigator.deviceMemory || 8, cores = navigator.hardwareConcurrency || 8;
  let tier = matchMedia("(pointer: coarse)").matches || mem <= 4 || cores <= 4 ? "mid" : "high";
  if (mem <= 2 || cores <= 2) tier = "low";
  let webgl = false, gpu = "";
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    if (gl) {
      webgl = true;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      gpu = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    }
  } catch (_) { /* без WebGL сцена покажет сообщение */ }
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) tier = "low";
  if (forced === "high" || forced === "mid" || forced === "low") tier = forced;
  const LEVELS = {
    high: { pr: 2, shadows: true, shadowMap: 2048, softShadows: true, bloom: true, fps: 0, detail: 1, courtPxM: 60 },
    mid: { pr: 1.5, shadows: true, shadowMap: 1024, softShadows: false, bloom: true, fps: 60, detail: 0.6, courtPxM: 40 },
    low: { pr: 1, shadows: false, shadowMap: 512, softShadows: false, bloom: false, fps: 30, detail: 0.45, courtPxM: 28 },
  };
  // рендерер с запасными вариантами: если контекст не создался с одними настройками, пробуем другие
  const makeRenderer = (THREE, opts) => {
    const tries = [
      { powerPreference: "high-performance", ...opts },
      { ...opts },
      { ...opts, powerPreference: "low-power" },
    ];
    let last;
    for (const o of tries) {
      try { return new THREE.WebGLRenderer(o); } catch (e) { last = e; }
    }
    throw last;
  };
  window.FCQuality = { tier, auto: !forced, webgl, gpu, makeRenderer, ...LEVELS[tier] };
})();
