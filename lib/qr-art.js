// QR-код билета для печати и экрана: уровень коррекции H, ссылка заглавными буквами (режим alphanumeric,
// код получается небольшим), в центре — пустое место под логотип. Центр не задевает служебные метки QR:
// у таких версий выравнивающая метка одна и стоит в правом нижнем углу.
const QRCode = require("qrcode");

// Текст в QR: ссылка на билет. Адрес сайта и путь /t/ нечувствительны к регистру, код и так заглавный.
const qrText = (base, code) => `${base}/t/${code}`.toUpperCase();

function qrMatrix(text) {
  const qr = QRCode.create(text, { errorCorrectionLevel: "H" });
  const n = qr.modules.size;
  let hole = Math.round(n * 0.22);
  if (hole % 2 === 0) hole++;
  const h0 = (n - hole) / 2;
  const inFinder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const inHole = (r, c) => r >= h0 && r < h0 + hole && c >= h0 && c < h0 + hole;
  const dots = [];
  let bits = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const on = !!qr.modules.get(r, c) && !inHole(r, c);
      bits += on ? "1" : "0";
      if (on && !inFinder(r, c)) dots.push([r, c]);
    }
  }
  return { n, version: qr.version, dots, bits, hole: { at: h0, size: hole }, finders: [[0, 0], [0, n - 7], [n - 7, 0]] };
}

module.exports = { qrText, qrMatrix };
