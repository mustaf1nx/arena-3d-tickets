// Отдельный поток: считает PDF билетов, не занимая основной поток сервера (там обслуживаются покупатели и вход).
const { parentPort } = require("worker_threads");
const PDF = require("./ticket-pdf");

parentPort.on("message", async ({ id, tickets, ctx }) => {
  try {
    const buf = await PDF.renderTickets(tickets, ctx);
    parentPort.postMessage({ id, buf: new Uint8Array(buf) });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err && err.message || err) });
  }
});
