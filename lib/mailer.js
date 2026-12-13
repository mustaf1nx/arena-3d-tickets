// Отправка билетов на почту через SMTP (SMTP_URL). Без SMTP_URL письма не уходят: ссылки видны на сайте и в админке.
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
async function sendTickets({ to, orderId, name, match, tickets, base, pretty }) {
  if (!enabled()) return "skipped";
  const attachments = [], rows = [];
  for (const t of tickets) {
    const url = `${base}/t/${t.code}`, cid = `qr-${t.code}@fc`;
    attachments.push({ filename: `билет-${pretty(t.code)}.png`, content: await QRCode.toBuffer(url, { type: "png", margin: 1, width: 280 }), cid });
    rows.push(`<tr><td style="padding:10px 12px 10px 0;vertical-align:middle"><img src="cid:${cid}" width="120" height="120" alt="QR" style="display:block"></td>
      <td style="padding:10px 0;vertical-align:middle;font:15px Arial,sans-serif;color:#14193a"><b>${esc(t.label)}</b><br>
      <a href="${esc(url)}" style="color:#2a7fb5">Открыть билет</a></td></tr>`);
  }
  const title = match ? match.title : "Матч";
  const html = `<div style="font:15px Arial,sans-serif;color:#14193a;max-width:560px">
    <h2 style="margin:0 0 6px">Ваши билеты: ${esc(title)}</h2>
    <p style="margin:0 0 4px">${esc(when(match.startsAt))} · ${esc(match.venue || "")}</p>
    <p style="margin:0 0 14px">Заказ <b>${esc(orderId)}</b>, покупатель: ${esc(name)}</p>
    <table style="border-collapse:collapse">${rows.join("")}</table>
    <p style="color:#555">Покажите QR-код на входе. Каждый билет проходит один раз. Сохраните письмо или ссылку.</p></div>`;
  const text = [`Ваши билеты: ${title}`, `${when(match.startsAt)} · ${match.venue || ""}`, `Заказ ${orderId}`, "",
    ...tickets.map(t => `${t.label}: ${base}/t/${t.code}`), "", "Покажите QR-код на входе. Каждый билет проходит один раз."].join("\n");
  await getTransport().sendMail({
    from: process.env.MAIL_FROM || "FC Semey Tickets <tickets@localhost>",
    to, subject: `Билеты: ${title} (заказ ${orderId})`, text, html, attachments,
  });
  return "sent";
}

module.exports = { sendTickets, enabled };
