// "Más": categorías (con sus tareas), estadísticas y enlace a ajustes.
import { h, icon, mount, api, attempt, sheet, field, colorPicker, confirmDialog, toast } from '../ui.js';
import { state, emit, loadCategories } from '../state.js';
import { taskRow } from '../task-item.js';
import { openTaskEditor } from '../task-editor.js';
import { barChart } from '../charts.js';

function editCategory(cat) {
  const isNew = !cat;
  let color = cat?.color ?? '#7a5cc4';
  const name = h('input', { type: 'text', value: cat?.name ?? '', maxlength: 60, required: true, placeholder: 'Ej.: Estudios' });
  const { close } = sheet(
    isNew ? 'Nueva categoría' : 'Editar categoría',
    h(
      'form',
      {
        class: 'stack',
        onsubmit: async (e) => {
          e.preventDefault();
          const body = { name: name.value, color };
          if (await attempt(() => (isNew ? api('categories', { method: 'POST', body }) : api(`categories/${cat.id}`, { method: 'PUT', body })))) {
            await loadCategories();
            emit('tasks');
            close();
          }
        },
      },
      field('Nombre', name),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), colorPicker(color, (c) => (color = c))),
      h(
        'div',
        { class: 'row between sheet-actions' },
        isNew
          ? h('span')
          : h(
              'button',
              {
                type: 'button',
                class: 'btn danger ghost',
                onclick: async () => {
                  if (!(await confirmDialog(`¿Borrar la categoría "${cat.name}"? Sus tareas se quedan sin categoría.`))) return;
                  if (await attempt(() => api(`categories/${cat.id}`, { method: 'DELETE' }))) {
                    await loadCategories();
                    emit('tasks');
                    close();
                    toast('Categoría borrada');
                  }
                },
              },
              'Borrar'
            ),
        h('button', { type: 'submit', class: 'btn primary' }, 'Guardar')
      )
    )
  );
  setTimeout(() => name.focus(), 50);
}

export async function renderCategories(root, params) {
  const selected = params.get('c') ? Number(params.get('c')) : null;
  const [{ tasks }, stats] = await Promise.all([api('tasks'), api('stats?weeks=8')]);

  if (selected) {
    const cat = state.catById.get(selected);
    const mine = tasks.filter((t) => t.category_id === selected);
    const pending = mine.filter((t) => t.recurrence || t.status !== 'done');
    const done = mine.filter((t) => !t.recurrence && t.status === 'done').slice(-20).reverse();
    mount(root, 
      h('div', { class: 'row between' }, h('a', { href: '#mas', class: 'link' }, icon('left'), 'Categorías'), h('button', { type: 'button', class: 'btn ghost', onclick: () => editCategory(cat) }, 'Editar')),
      h('h2', { class: 'page-title' }, h('span', { class: 'dot big', style: { background: cat?.color } }), cat?.name ?? 'Categoría'),
      h('ul', { class: 'list' }, pending.length ? pending.map((t) => taskRow(t, { showDate: true })) : h('li', { class: 'empty' }, 'No hay tareas pendientes.')),
      h('button', { type: 'button', class: 'btn ghost block', onclick: () => openTaskEditor({ category_id: selected }) }, '+ Añadir tarea'),
      done.length > 0 && h('details', { class: 'done-list' }, h('summary', {}, `Hechas (${done.length})`), h('ul', { class: 'list' }, done.map((t) => taskRow(t, { showDate: true }))))
    );
    return;
  }

  const counts = (id) => {
    const mine = tasks.filter((t) => t.category_id === id);
    return { pending: mine.filter((t) => t.recurrence || t.status !== 'done').length, recurring: mine.filter((t) => t.recurrence).length };
  };

  const weekLabel = (w) => {
    const [, m, d] = w.split('-');
    return `${Number(d)}/${Number(m)}`;
  };
  const series = [...state.categories.map((c) => ({ key: String(c.id), name: c.name, color: c.color })), { key: '0', name: 'Sin categoría', color: '#9aa3a0' }].filter((s) =>
    stats.weeks.some((w) => w.counts[s.key])
  );

  mount(root, 
    h('h2', { class: 'section-title' }, 'Categorías'),
    h(
      'ul',
      { class: 'list cat-list' },
      state.categories.map((c) => {
        const n = counts(c.id);
        return h(
          'li',
          {},
          h(
            'a',
            { class: 'cat-link', href: `#mas?c=${c.id}` },
            h('span', { class: 'dot big', style: { background: c.color } }),
            h('span', { class: 'grow' }, h('strong', {}, c.name), h('span', { class: 'muted small block' }, `${n.pending} pendientes${n.recurring ? ` · ${n.recurring} se repiten` : ''}`)),
            h('span', { class: 'muted' }, icon('right'))
          )
        );
      })
    ),
    h('button', { type: 'button', class: 'btn ghost block', onclick: () => editCategory(null) }, '+ Nueva categoría'),

    h('h2', { class: 'section-title' }, 'Estadísticas'),
    h(
      'div',
      { class: 'stat-tiles' },
      h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, 'Esta semana'), h('span', { class: 'tile-value' }, `${stats.thisWeek.done}/${stats.thisWeek.planned}`), h('span', { class: 'tile-sub' }, 'tareas previstas hechas')),
      h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, 'Pendientes'), h('span', { class: 'tile-value' }, stats.pending), h('span', { class: 'tile-sub' }, 'tareas sin terminar')),
      h(
        'div',
        { class: 'tile' },
        h('span', { class: 'tile-label' }, 'Últimas 8 semanas'),
        h('span', { class: 'tile-value' }, Object.values(stats.byCategory).reduce((a, b) => a + b, 0)),
        h('span', { class: 'tile-sub' }, 'tareas completadas')
      )
    ),
    series.length
      ? h(
          'div',
          { class: 'card pad' },
          h('h3', { class: 'card-title' }, 'Tareas hechas por semana'),
          barChart({
            title: 'Tareas hechas por semana y categoría',
            stacked: true,
            series,
            format: (v) => String(Math.round(v)),
            groups: stats.weeks.map((w) => ({ label: weekLabel(w.week), fullLabel: `Semana del ${weekLabel(w.week)}`, values: Object.fromEntries(Object.entries(w.counts).map(([k, v]) => [String(k), v])) })),
          })
        )
      : h('p', { class: 'empty' }, 'Cuando completes tareas verás aquí tus estadísticas.'),

    h('h2', { class: 'section-title' }, 'Herramientas'),
    h('a', { class: 'btn block', href: '#habitos' }, icon('heart'), 'Mis hábitos'),
    h('a', { class: 'btn block', href: '#tablero' }, icon('board'), 'Tablero'),
    h('a', { class: 'btn block', href: '#importar' }, icon('note'), 'Organizar tareas con ChatGPT'),
    h('h2', { class: 'section-title' }, 'Configuración'),
    h('a', { class: 'btn block', href: '#ajustes' }, icon('settings'), 'Ajustes, calendarios y avisos')
  );
}
