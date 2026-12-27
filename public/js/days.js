// Tareas, eventos y pagos fijos agrupados por día (Hoy y Semana).
import { api, addDays, pad, ymd } from './ui.js';

export const localIso = (iso) => {
  const d = new Date(iso);
  return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function eventDays(ev) {
  // Días (locales) que ocupa un evento.
  if (ev.all_day) {
    const out = [];
    for (let d = ev.start; d < ev.end; d = addDays(d, 1)) out.push(d);
    return out;
  }
  const s = new Date(ev.start);
  const e = new Date(new Date(ev.end).getTime() - 1);
  const out = [];
  for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d <= e; d.setDate(d.getDate() + 1)) out.push(ymd(d));
  return out.length ? out : [localIso(ev.start).slice(0, 10)];
}

export async function loadDays(from, to) {
  const [agenda, cal] = await Promise.all([
    api(`agenda?from=${from}&to=${to}&overdue=1`),
    api(`/api/calendars/events?from=${from}&to=${to}`).catch(() => ({ events: [] })),
  ]);
  const byDay = new Map();
  for (let d = from; d <= to; d = addDays(d, 1)) byDay.set(d, { tasks: [], events: [], fixed: [] });
  for (const o of agenda.occurrences) byDay.get(o.date)?.tasks.push(o);
  for (const ev of cal.events) for (const d of eventDays(ev)) byDay.get(d)?.events.push(ev);
  for (const f of agenda.fixed) byDay.get(f.date)?.fixed.push(f);
  return { byDay, overdue: agenda.overdue };
}
