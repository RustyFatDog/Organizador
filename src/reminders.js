/** Avisos programados: tareas, gastos fijos y presupuestos. Se revisa cada minuto. */
import { db } from './db.js';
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
