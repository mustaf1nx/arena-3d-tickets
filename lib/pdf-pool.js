// Очередь PDF: один фоновый поток, задания по одному. Если поток упал или завис, задание считаем в основном потоке,
// а поток поднимаем заново для следующих заданий. Так билеты не пропадают даже при сбое.
const path = require("path");
const { Worker } = require("worker_threads");
const PDF = require("./ticket-pdf");

const TIMEOUT_MS = 60e3;
let worker = null, current = null, seq = 0;
const jobs = [];

function start() {
  const w = new Worker(path.join(__dirname, "pdf-worker.js"));
  worker = w;
  w.unref();
  w.on("message", m => {
    const job = current;
    if (w !== worker || !job || m.id !== job.id) return;
    current = null;
    clearTimeout(job.timer);
    if (m.error) fallback(job); else job.resolve(Buffer.from(m.buf));
    pump();
  });
  // падение текущего потока: задание считаем сами; события от уже остановленного потока игнорируем
  const broke = () => {
    if (w !== worker) return;
    const job = current;
    worker = null; current = null;
    if (job) { clearTimeout(job.timer); fallback(job); }
    pump();
  };
  w.on("error", broke);
  w.on("exit", broke);
}

function fallback(job) {
  PDF.renderTickets(job.tickets, job.ctx).then(job.resolve, job.reject);
}

function pump() {
  if (current || !jobs.length) return;
  current = jobs.shift();
  try { if (!worker) start(); } catch (_) { const job = current; current = null; fallback(job); pump(); return; }
  current.timer = setTimeout(() => {
    const job = current;
    if (!job) return;
    current = null;
    if (worker) { const w = worker; worker = null; w.terminate().catch(() => {}); }
    fallback(job);
    pump();
  }, TIMEOUT_MS);
  worker.postMessage({ id: current.id, tickets: current.tickets, ctx: current.ctx });
}

// tickets и ctx — только данные (без функций)
function render(tickets, ctx) {
  return new Promise((resolve, reject) => {
    jobs.push({ id: ++seq, tickets, ctx, resolve, reject, timer: null });
    pump();
  });
}

module.exports = { render };
