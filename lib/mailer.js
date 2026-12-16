// Отправка билетов на почту через SMTP (SMTP_URL): PDF со всеми билетами во вложении, ссылка на заказ и QR каждого билета.
// Без SMTP_URL письма не уходят: билеты доступны на странице заказа и в админке.
const nodemailer = require("nodemailer");
const QRCode = require("qrcode");

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const when = iso => new Date(iso).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

let transport = null;
const enabled = () => !!process.env.SMTP_URL;
function getTransport() {
  if (!transport) transport = nodemailer.createTransport(process.env.SMTP_URL);
  return transport;
}

// Возвращает "sent" или "skipped". Ошибки сети и SMTP выбрасываются наружу.
async function sendTickets({ to, order, match, tickets, base, orderUrl, pdf, qrText, pretty }) {
  if (!enabled()) return "skipped";
  const attachments = [], rows = [];
  if (pdf) attachments.push({ filename: `FC-Semey-${order.id}.pdf`, content: pdf, contentType: "application/pdf" });
  for (const t of tickets) {
    const url = `${base}/t/${t.code}`, cid = `qr-${t.code}@fc`;
    attachments.push({ filename: `qr-${t.code}.png`, content: await QRCode.toBuffer(qrText(base, t.code), { type: "png", margin: 1, width: 280, errorCorrectionLevel: "M" }), cid });
    rows.push(`<tr><td style="padding:10px 14px 10px 0;vertical-align:middle"><img src="cid:${cid}" width="112" height="112" alt="QR" style="display:block;border-radius:8px"></td>
      <td style="padding:10px 0;vertical-align:middle;font:15px Arial,sans-serif;color:#14193a"><b>${esc(t.label)}</b><br>
      <span style="font:12px monospace;color:#5d6782">${esc(pretty(t.code))}</span><br>
      <a href="${esc(url)}" style="color:#2a7fb5">Открыть билет</a></td></tr>`);
  }
  const title = match ? match.title : "Матч";
  const html = `<div style="font:15px Arial,sans-serif;color:#14193a;max-width:580px">
    <div style="background:#0b1638;color:#fff;border-radius:14px;padding:18px 20px;border-top:4px solid #f0c179">
      <div style="font:bold 12px Arial,sans-serif;letter-spacing:2px;color:#87cee6">FC SEMEY · БИЛЕТЫ</div>
      <div style="font:bold 22px Arial,sans-serif;margin:6px 0 4px">${esc(title)}</div>
      <div style="color:#f0c179;font-weight:bold">${esc(when(match.startsAt))}</div>
    </div>
    <p style="margin:16px 0 6px">Здравствуйте, ${esc(order.name)}! Оплата прошла, билеты во вложении (PDF). Заказ <b>${esc(order.id)}</b>.</p>
    <p style="margin:0 0 14px"><a href="${esc(orderUrl)}" style="display:inline-block;background:#f0c179;color:#141005;text-decoration:none;font-weight:bold;padding:10px 18px;border-radius:999px">Открыть заказ и скачать билеты</a></p>
    <table style="border-collapse:collapse">${rows.join("")}</table>
    <p style="color:#5d6782;font-size:13px">Покажите QR-код на входе: с экрана телефона или распечатанный. Каждый билет проходит один раз. Не публикуйте QR-код в соцсетях.</p></div>`;
  const text = [`Билеты: ${title}`, when(match.startsAt), `Заказ ${order.id}`, `Скачать билеты: ${orderUrl}`, "",
    ...tickets.map(t => `${t.label}: ${base}/t/${t.code}`), "", "Покажите QR-код на входе. Каждый билет проходит один раз."].join("\n");
  await getTransport().sendMail({
    from: process.env.MAIL_FROM || "FC Semey Tickets <tickets@localhost>",
    to, subject: `Билеты: ${title} (заказ ${order.id})`, text, html, attachments,
  });
  return "sent";
}

module.exports = { sendTickets, enabled };
