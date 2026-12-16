// SMS со ссылкой на билеты. SMS_PROVIDER: пусто — не отправляем (статус «skipped»), «log» — пишем текст в лог сервера.
// Настоящего SMS-провайдера подключить в send(): нужны его адрес API и ключ.
const PROVIDER = (process.env.SMS_PROVIDER || "").toLowerCase();

const enabled = () => PROVIDER === "log";
const digits = phone => String(phone || "").replace(/\D/g, "").replace(/^8(\d{10})$/, "7$1");

// Возвращает «sent», «logged» или «skipped». Ошибки провайдера выбрасываются наружу.
async function send(phone, text) {
  const to = digits(phone);
  if (!PROVIDER || to.length < 10) return "skipped";
  if (PROVIDER === "log") {
    console.log(`SMS -> +${to}: ${text}`);
    return "logged";
  }
  throw new Error(`SMS-провайдер «${PROVIDER}» не подключён`);
}

const ticketsText = ({ orderId, title, link }) => `FC Semey: билеты на матч ${title}, заказ ${orderId}. Скачать: ${link}`;

module.exports = { send, enabled, ticketsText };
