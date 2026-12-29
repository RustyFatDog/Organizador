// Tablero: Pendiente / En curso / Hecho (tareas que no se repiten).
import { h, icon, mount, api, attempt, dayLabel, PRIORITIES } from '../ui.js';
import { state, catColor, catName, emit } from '../state.js';
import { cheer } from '../cheer.js';
import { openTaskEditor } from '../task-editor.js';

const COLUMNS = [
  ['todo', 'Pendiente'],
  ['doing', 'En curso'],
  ['done', 'Hecho'],
];
let filter = null; // id de categoría

async function move(task, status) {
  if (task.status === status) return;
  if (await attempt(() => api(`tasks/${task.id}`, { method: 'PUT', body: { status } }))) {
    emit('tasks');
    if (status === 'done') cheer();
  }
}

export async function renderBoard(root) {
  const { tasks } = await api('tasks');
  const twoWeeksAgo = new Date(Date.now() - 14 * 86400000).toISOString();
  const list = tasks.filter((t) => !t.recurrence && (!filter || t.category_id === filter) && (t.status !== 'done' || (t.completed_at ?? '') >= twoWeeksAgo));

  const chips = h(
    'div',
    { class: 'chips', role: 'group', 'aria-label': 'Filtrar por categoría' },
    h('button', { type: 'button', class: `chip${!filter ? ' is-on' : ''}`, 'aria-pressed': String(!filter), onclick: () => ((filter = null), renderBoard(root)) }, 'Todas'),
    state.categories.map((c) =>
      h(
        'button',
        { type: 'button', class: `chip${filter === c.id ? ' is-on' : ''}`, 'aria-pressed': String(filter === c.id), onclick: () => ((filter = c.id), renderBoard(root)) },
        h('span', { class: 'dot', style: { background: c.color } }),
        c.name
      )
    )
  );

  const card = (t, colIdx) =>
    h(
      'article',
      {
        class: `card task-card prio-${t.priority}`,
        style: { '--cat': catColor(t.category_id) },
        draggable: 'true',
        ondragstart: (e) => {
          e.dataTransfer.setData('text/plain', String(t.id));
          e.dataTransfer.effectAllowed = 'move';
        },
      },
      h(
        'button',
        { type: 'button', class: 'card-main', onclick: () => openTaskEditor(t) },
        h('span', { class: 'task-title' }, t.title),
        h(
          'span',
          { class: 'task-meta' },
          h('span', { class: 'cat-tag' }, h('span', { class: 'dot', style: { background: catColor(t.category_id) } }), catName(t.category_id)),
          t.due_date && h('span', {}, dayLabel(t.due_date), t.due_time ? ` ${t.due_time}` : ''),
          t.priority === 1 && h('span', { class: 'prio-flag' }, icon('flag'), PRIORITIES[1]),
          t.subtasks.length > 0 && h('span', {}, icon('list'), `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length}`)
        )
      ),
      h(
        'div',
        { class: 'card-moves' },
        colIdx > 0 && h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Mover a ${COLUMNS[colIdx - 1][1]}`, onclick: () => move(t, COLUMNS[colIdx - 1][0]) }, icon('left')),
        colIdx < 2 && h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Mover a ${COLUMNS[colIdx + 1][1]}`, onclick: () => move(t, COLUMNS[colIdx + 1][0]) }, icon('right'))
      )
    );

  const columns = COLUMNS.map(([status, label], i) => {
    const items = list.filter((t) => t.status === status);
    const col = h(
      'section',
      {
        class: `board-col col-${status}`,
        ondragover: (e) => {
          e.preventDefault();
          col.classList.add('is-over');
        },
        ondragleave: () => col.classList.remove('is-over'),
        ondrop: (e) => {
          e.preventDefault();
          col.classList.remove('is-over');
          const t = list.find((x) => x.id === Number(e.dataTransfer.getData('text/plain')));
          if (t) move(t, status);
        },
      },
      h('h2', { class: 'col-title' }, label, h('span', { class: 'count' }, items.length)),
      h('div', { class: 'col-cards' }, items.length ? items.map((t) => card(t, i)) : h('p', { class: 'empty small' }, status === 'done' ? 'Lo que termines aparece aquí' : 'Sin tareas')),
      status === 'todo' && h('button', { type: 'button', class: 'btn ghost block', onclick: () => openTaskEditor({ status: 'todo', category_id: filter ?? state.categories[0]?.id, due_date: null }) }, '+ Añadir tarea')
    );
    return col;
  });

  mount(root, chips, h('div', { class: 'board' }, columns), h('p', { class: 'muted small center' }, 'Las tareas que se repiten se marcan desde Hoy o desde el Calendario.'));
}
