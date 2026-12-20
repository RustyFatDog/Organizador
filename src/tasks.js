import { db, tx } from './db.js';
import { bus } from './events.js';
import { addDays, expandRecurrence, isHm, isYmd, localDateTime, parseYmd, today, ymd } from './dates.js';

const STATUSES = ['todo', 'doing', 'done'];
const FREQS = ['daily', 'weekly', 'monthly', 'yearly'];

const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);

// ---------- categorías ----------

export function listCategories() {
  return db.prepare('SELECT * FROM categories ORDER BY sort, id').all();
}

function cleanColor(c, fallback = '#6b7280') {
  return /^#[0-9a-f]{6}$/i.test(String(c)) ? String(c) : fallback;
}

export function saveCategory(id, { name, color, sort }) {
  name = str(name, 60);
  if (!name) throw new Error('Falta el nombre');
  if (id) {
    db.prepare('UPDATE categories SET name = ?, color = ?, sort = COALESCE(?, sort) WHERE id = ?').run(
      name,
      cleanColor(color),
      sort ?? null,
      id
    );
  } else {
    const max = db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM categories').get().s;
    id = Number(db.prepare('INSERT INTO categories (name, color, sort) VALUES (?, ?, ?)').run(name, cleanColor(color), max).lastInsertRowid);
  }
  bus.emit('change', 'tasks');
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
}

export function deleteCategory(id) {
  const r = db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  bus.emit('change', 'tasks');
  return r.changes > 0;
}

// ---------- tareas ----------

function parseRule(raw) {
  if (!raw) return null;
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}

function hydrate(row) {
  if (!row) return null;
  return {
    ...row,
    recurrence: parseRule(row.recurrence),
    sync_calendar: Boolean(row.sync_calendar),
    subtasks: db.prepare('SELECT * FROM subtasks WHERE task_id = ? ORDER BY sort, id').all(row.id).map((s) => ({ ...s, done: Boolean(s.done) })),
  };
}

export function getTask(id) {
  return hydrate(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
}

export function listTasks({ category, status, undated } = {}) {
  const where = [];
  const args = [];
  if (category) {
    where.push('category_id = ?');
    args.push(category);
  }
  if (status) {
    where.push('status = ?');
    args.push(status);
  }
  if (undated) where.push('due_date IS NULL');
  const sql = `SELECT * FROM tasks ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY (due_date IS NULL), due_date, (due_time IS NULL), due_time, priority, sort, id`;
  return db.prepare(sql).all(...args).map(hydrate);
}

function cleanRule(r, dueDate) {
  if (!r || !r.freq) return null;
  if (!FREQS.includes(r.freq)) throw new Error('Repetición no válida');
  if (!dueDate) throw new Error('Una tarea que se repite necesita fecha de inicio');
  const rule = { freq: r.freq, interval: Math.min(99, Math.max(1, Number.parseInt(r.interval, 10) || 1)) };
  if (r.freq === 'weekly' && Array.isArray(r.byweekday)) {
    const days = [...new Set(r.byweekday.map(Number).filter((d) => d >= 0 && d <= 6))].sort();
    if (days.length) rule.byweekday = days;
  }
  if (r.until) {
    if (!isYmd(r.until)) throw new Error('Fecha de fin no válida');
    rule.until = r.until;
  }
  return rule;
}

function clean(input, existing = {}) {
  const t = { ...existing, ...input };
  const out = {
    title: str(t.title, 200),
    notes: str(t.notes, 5000),
    category_id: t.category_id ? Number(t.category_id) : null,
    priority: [1, 2, 3].includes(Number(t.priority)) ? Number(t.priority) : 2,
    status: STATUSES.includes(t.status) ? t.status : 'todo',
    due_date: t.due_date ? String(t.due_date) : null,
    due_time: t.due_time ? String(t.due_time) : null,
    duration_min: Math.min(24 * 60, Math.max(5, Number.parseInt(t.duration_min, 10) || 60)),
    remind_min: t.remind_min === null || t.remind_min === '' || t.remind_min === undefined ? null : Math.max(0, Number.parseInt(t.remind_min, 10) || 0),
    sync_calendar: t.sync_calendar === false || t.sync_calendar === 0 ? 0 : 1,
  };
  if (!out.title) throw new Error('Falta el título');
  if (out.due_date && !isYmd(out.due_date)) throw new Error('Fecha no válida');
  if (out.due_time && !isHm(out.due_time)) throw new Error('Hora no válida');
  if (!out.due_date) out.due_time = null;
  out.recurrence = JSON.stringify(cleanRule(parseRule(t.recurrence), out.due_date));
  if (out.recurrence === 'null') out.recurrence = null;
  return out;
}

function saveSubtasks(taskId, subtasks) {
  if (!Array.isArray(subtasks)) return;
  db.prepare('DELETE FROM subtasks WHERE task_id = ?').run(taskId);
  const ins = db.prepare('INSERT INTO subtasks (task_id, title, done, sort) VALUES (?, ?, ?, ?)');
  subtasks
    .map((s) => ({ title: str(s.title, 200), done: s.done ? 1 : 0 }))
    .filter((s) => s.title)
    .slice(0, 100)
    .forEach((s, i) => ins.run(taskId, s.title, s.done, i));
}

export function createTask(input) {
  const t = clean(input);
  const id = tx(() => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO tasks (title, notes, category_id, priority, status, due_date, due_time, duration_min, recurrence, remind_min, sync_calendar, completed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(t.title, t.notes, t.category_id, t.priority, t.status, t.due_date, t.due_time, t.duration_min, t.recurrence, t.remind_min, t.sync_calendar, t.status === 'done' ? new Date().toISOString() : null)
        .lastInsertRowid
    );
    saveSubtasks(id, input.subtasks);
    return id;
  });
  bus.emit('change', 'tasks');
  bus.emit('task-saved', id);
  return getTask(id);
}

/** Crea varias tareas (importadas de ChatGPT). Si alguna no es válida, no crea ninguna. */
export function createTasks(list) {
  if (!Array.isArray(list) || !list.length) throw new Error('No hay tareas que añadir');
  if (list.length > 100) throw new Error('Como mucho 100 tareas a la vez');
  list.forEach((input, i) => {
    try {
      clean(input ?? {});
    } catch (e) {
      throw new Error(`Tarea ${i + 1}: ${e.message}`);
    }
  });
  return list.map((input) => createTask(input));
}

export function updateTask(id, input) {
  const existing = getTask(id);
  if (!existing) return null;
  const t = clean(input, existing);
  const completedAt =
    t.status === 'done' ? existing.completed_at || new Date().toISOString() : null;
  tx(() => {
    db.prepare(
      `UPDATE tasks SET title = ?, notes = ?, category_id = ?, priority = ?, status = ?, due_date = ?, due_time = ?,
         duration_min = ?, recurrence = ?, remind_min = ?, sync_calendar = ?, completed_at = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(t.title, t.notes, t.category_id, t.priority, t.status, t.due_date, t.due_time, t.duration_min, t.recurrence, t.remind_min, t.sync_calendar, completedAt, id);
    if ('subtasks' in input) saveSubtasks(id, input.subtasks);
    if (input.sort !== undefined) db.prepare('UPDATE tasks SET sort = ? WHERE id = ?').run(Number(input.sort) || 0, id);
  });
  bus.emit('change', 'tasks');
  bus.emit('task-saved', id);
  return getTask(id);
}

export function deleteTask(id) {
  const link = db.prepare('SELECT * FROM task_links WHERE task_id = ?').get(id);
  const r = db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
  if (r.changes) {
    bus.emit('change', 'tasks');
    bus.emit('task-deleted', { id, link });
  }
  return r.changes > 0;
}

export function toggleSubtask(taskId, subId, done) {
  db.prepare('UPDATE subtasks SET done = ? WHERE id = ? AND task_id = ?').run(done ? 1 : 0, subId, taskId);
  bus.emit('change', 'tasks');
  return getTask(taskId);
}

/** Marca como hecha (o no) una tarea; si se repite, solo la repetición de ese día. */
export function setDone(id, date, done) {
  const task = getTask(id);
  if (!task) return null;
  if (task.recurrence) {
    if (!isYmd(date)) throw new Error('Falta la fecha de la repetición');
    if (done) db.prepare('INSERT OR IGNORE INTO task_done (task_id, date) VALUES (?, ?)').run(id, date);
    else db.prepare('DELETE FROM task_done WHERE task_id = ? AND date = ?').run(id, date);
    bus.emit('change', 'tasks');
    return getTask(id);
  }
  return updateTask(id, { status: done ? 'done' : 'todo' });
}

/** Quita una repetición concreta de una serie (o la vuelve a poner). */
export function skipOccurrence(id, date, skip = true) {
  if (skip) db.prepare('INSERT OR IGNORE INTO task_skip (task_id, date) VALUES (?, ?)').run(id, date);
  else db.prepare('DELETE FROM task_skip WHERE task_id = ? AND date = ?').run(id, date);
  bus.emit('change', 'tasks');
  bus.emit('task-saved', id);
}

// ---------- repeticiones en un rango ----------

/**
 * Todas las apariciones de tareas con fecha entre from y to.
 * Devuelve [{ task, date, done, start, end }] (start/end en hora local ISO sin zona si tienen hora).
 */
export function occurrences(from, to) {
  const rows = db
    .prepare(
      `SELECT * FROM tasks WHERE due_date IS NOT NULL AND (
         (recurrence IS NULL AND due_date BETWEEN ? AND ?) OR (recurrence IS NOT NULL AND due_date <= ?))`
    )
    .all(from, to, to)
    .map(hydrate);

  const doneQ = db.prepare('SELECT date FROM task_done WHERE task_id = ? AND date BETWEEN ? AND ?');
  const skipQ = db.prepare('SELECT date FROM task_skip WHERE task_id = ? AND date BETWEEN ? AND ?');
  const out = [];
  for (const task of rows) {
    if (!task.recurrence) {
      out.push(occ(task, task.due_date, task.status === 'done'));
      continue;
    }
    const done = new Set(doneQ.all(task.id, from, to).map((r) => r.date));
    const skip = new Set(skipQ.all(task.id, from, to).map((r) => r.date));
    for (const date of expandRecurrence(task.due_date, task.recurrence, from, to)) {
      if (!skip.has(date)) out.push(occ(task, date, done.has(date)));
    }
  }
  return out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.task.priority - b.task.priority));
}

function occ(task, date, done) {
  if (!task.due_time) return { task, date, done, allDay: true, start: date, end: addDays(date, 1) };
  const start = localDateTime(date, task.due_time);
  const end = new Date(start.getTime() + task.duration_min * 60000);
  const iso = (d) => `${ymd(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return { task, date, done, allDay: false, start: iso(start), end: iso(end) };
}

/** Tareas sin hacer con fecha pasada (solo las que no se repiten). */
export function overdue() {
  return db
    .prepare(`SELECT * FROM tasks WHERE recurrence IS NULL AND status != 'done' AND due_date < ? ORDER BY due_date, priority`)
    .all(today())
    .map(hydrate);
}

// ---------- estadísticas ----------

/** Tareas hechas por semana y categoría en las últimas `weeks` semanas. */
export function stats(weeks = 8) {
  const t = parseYmd(today());
  const monday = ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - ((t.getDay() + 6) % 7)));
  const from = addDays(monday, -7 * (weeks - 1));
  const weekOf = (date) => {
    const d = parseYmd(date);
    return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));
  };

  const done = [
    ...db
      .prepare(`SELECT category_id, completed_at FROM tasks WHERE recurrence IS NULL AND status = 'done' AND completed_at IS NOT NULL`)
      .all()
      .map((r) => ({ category_id: r.category_id, day: ymd(new Date(r.completed_at)) }))
      .filter((r) => r.day >= from),
    ...db
      .prepare(`SELECT t.category_id, d.date AS day FROM task_done d JOIN tasks t ON t.id = d.task_id WHERE d.date >= ?`)
      .all(from),
  ];

  const weeksList = Array.from({ length: weeks }, (_, i) => addDays(from, i * 7));
  const byWeek = Object.fromEntries(weeksList.map((w) => [w, {}]));
  const byCategory = {};
  for (const r of done) {
    const w = weekOf(r.day);
    if (!byWeek[w]) continue;
    const c = r.category_id ?? 0;
    byWeek[w][c] = (byWeek[w][c] || 0) + 1;
    byCategory[c] = (byCategory[c] || 0) + 1;
  }

  // Cumplimiento de esta semana: hechas / previstas.
  const sunday = addDays(monday, 6);
  const planned = occurrences(monday, sunday);
  const pending = db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE status != 'done' AND recurrence IS NULL`).get().n;

  return {
    weeks: weeksList.map((w) => ({ week: w, counts: byWeek[w] })),
    byCategory,
    thisWeek: { planned: planned.length, done: planned.filter((o) => o.done).length },
    pending,
  };
}
