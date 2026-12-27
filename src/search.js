/** Buscador: tareas, eventos y movimientos que contienen todas las palabras (sin contar tildes ni mayúsculas). */
import { db } from './db.js';
import { today, ymd } from './dates.js';
import { listTasks } from './tasks.js';
import { norm } from '../public/js/import-format.js';

const LIMIT = 50;

// shortcut: recorre todas las filas en cada búsqueda; pasar a FTS5 si algún día hay decenas de miles.
export function search(q) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hit = (...texts) => {
    const text = norm(texts.join(' '));
    return words.every((w) => text.includes(w));
  };
  const group = (items) => ({ total: items.length, items: items.slice(0, LIMIT) });
  if (!words.length) return { tasks: group([]), events: group([]), transactions: group([]) };

  const catNames = new Map(db.prepare('SELECT id, name FROM categories').all().map((c) => [c.id, c.name]));
  const isDone = (t) => !t.recurrence && t.status === 'done';
  const tasks = listTasks()
    .filter((t) => hit(t.title, t.notes, catNames.get(t.category_id) ?? '', ...t.subtasks.map((s) => s.title)))
    .sort((a, b) => isDone(a) - isDone(b) || (b.due_date ?? '').localeCompare(a.due_date ?? ''));

  // Primero lo próximo (de antes a después) y luego lo pasado (de reciente a antiguo).
  const t = today();
  const day = (e) => (e.all_day ? e.start : ymd(new Date(e.start)));
  const found = db
    .prepare(
      `SELECT e.*, c.name AS calendar_name, c.color, a.provider
       FROM cal_events e JOIN calendars c ON c.id = e.calendar_id JOIN cal_accounts a ON a.id = c.account_id
       WHERE c.visible = 1 ORDER BY e.start`
    )
    .all()
    .filter((e) => hit(e.title, e.location, e.description));
  const seen = new Set();
  const events = [...found.filter((e) => day(e) >= t), ...found.filter((e) => day(e) < t).reverse()].filter((e) => {
    const key = `${e.calendar_id} ${e.series_id ?? e.remote_id}`; // de un evento que se repite, solo el más cercano
    return !seen.has(key) && seen.add(key);
  });

  const transactions = db
    .prepare(
      `SELECT t.*, f.name AS category_name FROM transactions t LEFT JOIN fin_categories f ON f.id = t.category_id
       ORDER BY t.date DESC, t.id DESC`
    )
    .all()
    .filter((x) => hit(x.note, x.category_name ?? ''));

  return { tasks: group(tasks), events: group(events), transactions: group(transactions) };
}
