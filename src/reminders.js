/** Avisos programados: tareas, gastos fijos y presupuestos. Se revisa cada minuto. */
import { db, getSetting } from './db.js';
import { bus } from './events.js';
import { addDays, localDateTime, monthOf, today } from './dates.js';
import { occurrences } from './tasks.js';
import * as finance from './finance.js';
import { notifyAll } from './push.js';

const DAY_HOUR = process.env.REMINDER_HOUR || '09:00'; // hora del aviso de tareas sin hora y de los fijos
const LATE_LIMIT_MS = 2 * 3600000; // si el servidor estuvo apagado, no avisar de cosas de hace más de 2 h

const eur = (c) => (c / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });

function once(key, fn) {
  const r = db.prepare('INSERT OR IGNORE INTO sent_alerts (key) VALUES (?)').run(key);
  if (r.changes) return fn();
}

function due(at, now) {
  return now >= at && now - at < LATE_LIMIT_MS;
}

const MAX_LINES = 6; // el iPhone recorta los avisos largos
const count = (n, one, many) => n && `${n} ${n === 1 ? one : many}`;

/** Aviso con las tareas pendientes, los eventos y los fijos del día, o null si no hay nada. */
export function morningSummary(date) {
  const dayStart = localDateTime(date);
  const dayEnd = localDateTime(addDays(date, 1));
  const pending = occurrences(date, date).filter((o) => !o.done);
  const events = db
    .prepare('SELECT e.title, e.start, e.end, e.all_day FROM cal_events e JOIN calendars c ON c.id = e.calendar_id WHERE c.visible = 1')
    .all()
    .filter((e) =>
      e.all_day
        ? e.start <= date && e.end > date
        : new Date(e.start) < dayEnd && (new Date(e.start) >= dayStart || new Date(e.end) > dayStart)
    );
  const fixed = finance.recurringBetween(date, date);

  const lines = [
    ...pending.map((o) => ({ time: o.task.due_time, text: o.task.title })),
    ...events.map((e) => ({
      time: e.all_day || new Date(e.start) < dayStart ? null : new Date(e.start).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }),
      text: e.title || '(sin título)',
    })),
  ]
    .sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99')) // lo que no tiene hora, al final
    .map((l) => `${l.time ? l.time + ' ' : ''}${l.text.slice(0, 60)}`)
    .concat(fixed.map((r) => `${r.kind === 'expense' ? 'Pago' : 'Cobro'}: ${r.name}, ${eur(r.amount)}`));
  if (!lines.length) return null;

  const pays = fixed.filter((r) => r.kind === 'expense').length;
  const counts = [
    count(pending.length, 'tarea', 'tareas'),
    count(events.length, 'evento', 'eventos'),
    count(pays, 'pago', 'pagos'),
    count(fixed.length - pays, 'cobro', 'cobros'),
  ].filter(Boolean);
  const shown = lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES - 1), `y ${lines.length - MAX_LINES + 1} más`] : lines;
  return {
    title: `Hoy: ${new Intl.ListFormat('es').format(counts)}`,
    body: shown.join('\n'),
    tag: 'morning',
    url: '/#hoy',
  };
}

export async function checkReminders(now = new Date()) {
  const t = today();
  // Tareas: hoy y los próximos 7 días (por si el aviso es con días de antelación).
  for (const o of occurrences(t, addDays(t, 7))) {
    if (o.done || o.task.remind_min === null) continue;
    const base = o.allDay ? localDateTime(o.date, DAY_HOUR) : localDateTime(o.date, o.task.due_time);
    const at = new Date(base.getTime() - o.task.remind_min * 60000);
    if (!due(at, now)) continue;
    await once(`task:${o.task.id}:${o.date}:${o.task.remind_min}`, () => {
      const when = o.allDay ? (o.date === t ? 'Hoy' : `El ${o.date.split('-').reverse().join('/')}`) : `A las ${o.task.due_time}`;
      return notifyAll({
        title: o.task.title,
        body: `${when}${o.task.notes ? ' · ' + o.task.notes.slice(0, 80) : ''}`,
        tag: `task-${o.task.id}-${o.date}`,
        url: `/#hoy?tarea=${o.task.id}&fecha=${o.date}`,
      });
    });
  }

  // Gastos e ingresos fijos del día.
  for (const r of finance.recurringBetween(t, t)) {
    if (!r.remind || !due(localDateTime(t, DAY_HOUR), now)) continue;
    await once(`fixed:${r.id}:${t}`, () =>
      notifyAll({
        title: r.kind === 'expense' ? `Pago de hoy: ${r.name}` : `Cobro de hoy: ${r.name}`,
        body: `${eur(r.amount)} — ya está apuntado en Ahorro`,
        tag: `fixed-${r.id}`,
        url: '/#ahorro/fijos',
      })
    );
  }

  // Resumen de la mañana. La hora va en la clave para que cambiarla valga ya para hoy.
  const at = getSetting('morning_summary', '08:00');
  if (at && due(localDateTime(t, at), now)) {
    await once(`morning:${t}:${at}`, () => {
      const message = morningSummary(t);
      return message && notifyAll(message);
    });
  }
}

// Presupuesto: aviso al pasar el 80 % y el 100 % de una categoría en el mes.
bus.on('expense-added', (txRow) => {
  if (!txRow.category_id) return;
  const cat = db.prepare('SELECT * FROM fin_categories WHERE id = ?').get(txRow.category_id);
  if (!cat?.budget) return;
  const month = monthOf(txRow.date);
  if (month !== monthOf(today())) return;
  const spent = finance.categorySpent(cat.id, month);
  const pct = spent / cat.budget;
  const level = pct >= 1 ? 100 : pct >= 0.8 ? 80 : 0;
  if (!level) return;
  once(`budget:${cat.id}:${month}:${level}`, () =>
    notifyAll({
      title: level === 100 ? `Presupuesto superado: ${cat.name}` : `Presupuesto al ${Math.round(pct * 100)} %: ${cat.name}`,
      body: `Llevas ${eur(spent)} de ${eur(cat.budget)} este mes`,
      tag: `budget-${cat.id}`,
      url: '/#ahorro/presupuestos',
    })
  )?.catch?.((e) => console.warn('[avisos]', e.message));
});

export function startReminders() {
  const tick = async () => {
    try {
      finance.runRecurring();
      await checkReminders();
    } catch (e) {
      console.warn('[avisos]', e.message);
    }
  };
  tick();
  setInterval(tick, 60000).unref();
  // Limpieza de avisos antiguos.
  setInterval(() => db.prepare("DELETE FROM sent_alerts WHERE sent_at < datetime('now', '-60 days')").run(), 86400000).unref();
}
