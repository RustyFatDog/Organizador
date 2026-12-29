// Hábitos: metas de días por semana, sus marcas y la energía de cada día.
import { db } from './db.js';
import { bus } from './events.js';
import { addDays, isYmd, today } from './dates.js';

const changed = () => bus.emit('change', 'habits');
const get = (id) => db.prepare('SELECT * FROM habits WHERE id = ?').get(id);

/** Semana que empieza en `from`: hábitos con sus días marcados, avance total y por área, y energía. */
export function habitsWeek(from) {
  if (!isYmd(from)) throw new Error('Fecha no válida');
  const to = addDays(from, 6);
  const marks = db.prepare('SELECT date FROM habit_done WHERE habit_id = ? AND date BETWEEN ? AND ? ORDER BY date');
  // Un hábito nuevo no cuenta en las semanas anteriores a crearlo.
  const habits = db
    .prepare('SELECT * FROM habits WHERE created <= ? ORDER BY id')
    .all(to)
    .map((x) => ({ ...x, days: marks.all(x.id, from, to).map((m) => m.date) }));

  const total = { done: 0, target: 0 };
  const areas = new Map();
  for (const x of habits) {
    const area = areas.get(x.category_id) ?? { category_id: x.category_id, done: 0, target: 0 };
    areas.set(x.category_id, area);
    for (const sum of [total, area]) {
      sum.done += Math.min(x.days.length, x.per_week); // pasarse en uno no tapa lo que falta en otro
      sum.target += x.per_week;
    }
  }
  const energy = Object.fromEntries(db.prepare('SELECT date, level FROM energy WHERE date BETWEEN ? AND ?').all(from, to).map((e) => [e.date, e.level]));
  return { habits, total, areas: [...areas.values()], energy };
}

export function saveHabit(id, { name, category_id, per_week }) {
  name = String(name ?? '').trim().slice(0, 80);
  if (!name) throw new Error('Falta el nombre');
  per_week = Number(per_week);
  if (!Number.isInteger(per_week) || per_week < 1 || per_week > 7) throw new Error('Elige entre 1 y 7 días por semana');
  category_id = Number(category_id) || null;
  if (category_id && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(category_id)) throw new Error('Esa categoría no existe');
  if (id) db.prepare('UPDATE habits SET name = ?, category_id = ?, per_week = ? WHERE id = ?').run(name, category_id, per_week, id);
  else id = Number(db.prepare('INSERT INTO habits (name, category_id, per_week, created) VALUES (?, ?, ?, ?)').run(name, category_id, per_week, today()).lastInsertRowid);
  changed();
  return get(id);
}

export function deleteHabit(id) {
  const r = db.prepare('DELETE FROM habits WHERE id = ?').run(id);
  changed();
  return r.changes > 0;
}

export function markHabit(id, date, done) {
  if (!isYmd(date)) throw new Error('Fecha no válida');
  if (!get(id)) return false;
  db.prepare(done ? 'INSERT OR IGNORE INTO habit_done (habit_id, date) VALUES (?, ?)' : 'DELETE FROM habit_done WHERE habit_id = ? AND date = ?').run(id, date);
  changed();
  return true;
}

/** level: 1-5, o null para quitar la del día. */
export function setEnergy(date, level) {
  if (!isYmd(date)) throw new Error('Fecha no válida');
  if (level === null) db.prepare('DELETE FROM energy WHERE date = ?').run(date);
  else if (Number.isInteger(level) && level >= 1 && level <= 5) db.prepare('INSERT INTO energy (date, level) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET level = excluded.level').run(date, level);
  else throw new Error('La energía va de 1 a 5');
  changed();
}
