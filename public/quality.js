// Уровень качества под устройство. «Высокий» — как раньше (мощные ПК), «средний» и «слабый» — та же сцена,
// но дешевле: меньше пикселей, проще тени и зрители. Плюс авто-понижение, если кадры тормозят.
// Принудительно: ?q=high | ?q=mid | ?q=low (тогда авто-понижение выключено).
(function () {
  "use strict";
  const forced = new URLSearchParams(location.search).get("q");
  const mem = navigator.deviceMemory || 8, cores = navigator.hardwareConcurrency || 8;
  let tier = matchMedia("(pointer: coarse)").matches || mem <= 4 || cores <= 4 ? "mid" : "high";
  if (mem <= 2 || cores <= 2) tier = "low";
  if (forced === "high" || forced === "mid" || forced === "low") tier = forced;
  const LEVELS = {
    high: { pr: 2, shadows: true, shadowMap: 2048, softShadows: true, bloom: true, fps: 0, detail: 1, courtPxM: 60 },
    mid: { pr: 1.5, shadows: true, shadowMap: 1024, softShadows: false, bloom: true, fps: 60, detail: 0.6, courtPxM: 40 },
    low: { pr: 1, shadows: false, shadowMap: 512, softShadows: false, bloom: false, fps: 30, detail: 0.45, courtPxM: 28 },
  };
  window.FCQuality = { tier, auto: !forced, ...LEVELS[tier] };
})();
