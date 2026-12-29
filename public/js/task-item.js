// Fila de tarea reutilizable (Hoy, Por categoría).
import { h, icon, api, attempt, toast, PRIORITIES, describeRule, dayLabel, ymd } from './ui.js';
import { catColor, catName, emit } from './state.js';
import { cheer } from './cheer.js';
import { openTaskEditor } from './task-editor.js';

export async function toggleDone(task, date, done) {
  const r = await attempt(() => api(`tasks/${task.id}/done`, { method: 'POST', body: { date, done } }));
  if (r) {
    emit('tasks');
    if (done) {
      toast(`Hecha: ${task.title}`, { action: 'Deshacer', onAction: () => toggleDone(task, date, false) });
      cheer();
    }
  }
}

export const taskCheck = (task, date, done) =>
  h('input', {
    type: 'checkbox',
    class: 'task-check',
    checked: done,
    'aria-label': `Marcar "${task.title}" como ${done ? 'pendiente' : 'hecha'}`,
    onchange: (e) => toggleDone(task, date, e.target.checked),
  });

/** occ: { task, date, done } o una tarea suelta (sin fecha o vista por categoría). */
export function taskRow(occ, { showDate = false } = {}) {
  const task = occ.task ?? occ;
  const date = occ.date ?? task.due_date;
  const series = !occ.task && task.recurrence; // la serie entera, sin un día concreto que marcar
  const done = occ.task ? occ.done : task.status === 'done';
  const subsDone = task.subtasks.filter((s) => s.done).length;

  const meta = [
    showDate && date && !series && h('span', {}, dayLabel(date)),
    task.due_time && h('span', {}, task.due_time),
    h('span', { class: 'cat-tag' }, h('span', { class: 'dot', style: { background: catColor(task.category_id) } }), catName(task.category_id)),
    task.priority === 1 && h('span', { class: 'prio-flag' }, icon('flag'), PRIORITIES[1]),
    task.recurrence && h('span', { title: describeRule(task.recurrence) }, icon('repeat'), describeRule(task.recurrence).split(':')[0]),
    task.subtasks.length > 0 && h('span', { 'aria-label': `${subsDone} de ${task.subtasks.length} pasos` }, icon('list'), `${subsDone}/${task.subtasks.length}`),
    task.remind_min !== null && h('span', { role: 'img', 'aria-label': 'Con aviso' }, icon('bell')),
    task.status === 'doing' && !task.recurrence && h('span', { class: 'doing-tag' }, 'En curso'),
  ];

  return h(
    'li',
    { class: `task-row${done ? ' is-done' : ''} prio-${task.priority}`, style: { '--cat': catColor(task.category_id) } },
    series ? h('span', { class: 'task-series' }, icon('repeat')) : taskCheck(task, date, done),
    h(
      'button',
      { type: 'button', class: 'task-main', onclick: () => openTaskEditor(task, { occurrenceDate: occ.date }) },
      h('span', { class: 'task-title' }, task.title),
      h('span', { class: 'task-meta' }, meta)
    )
  );
}

export function eventRow(ev, { showDate = false } = {}) {
  const start = new Date(ev.start);
  const time = ev.all_day ? 'Todo el día' : start.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  return h(
    'li',
    { class: 'event-row', style: { '--cat': ev.color } },
    h('span', { class: 'event-bar', 'aria-hidden': 'true' }),
    h(
      'div',
      { class: 'task-main' },
      h('span', { class: 'task-title' }, ev.title),
      h('span', { class: 'task-meta' }, showDate && h('span', {}, dayLabel(ev.all_day ? ev.start : ymd(start))), h('span', {}, time), h('span', {}, ev.provider === 'google' ? 'Google · ' : 'iCloud · ', ev.calendar_name), ev.location && h('span', {}, icon('pin'), ev.location))
    )
  );
}
