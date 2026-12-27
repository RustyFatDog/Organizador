// Buscador de tareas, eventos y movimientos.
import { h, mount, api } from '../ui.js';
import { taskRow, eventRow } from '../task-item.js';
import { loadFinance, transactionRow } from './finance.js';

export async function renderSearch(root) {
  // Si algo cambia mientras se busca, se refrescan los resultados sin tocar lo escrito.
  const open = root.querySelector('.search-input');
  if (open) return open.refresh();

  const results = h('div', { role: 'region', 'aria-label': 'Resultados' });
  const status = h('p', { class: 'muted small', role: 'status' }, 'Busca en tareas, eventos y movimientos');
  let last = 0;

  const section = (title, { total, items }, row) =>
    total > 0 && [
      h('h2', { class: 'section-title' }, title),
      h('ul', { class: 'list' }, items.map(row)),
      total > items.length && h('p', { class: 'muted small' }, `Se muestran ${items.length} de ${total}. Añade otra palabra para afinar.`),
    ];

  const run = async () => {
    const turn = ++last;
    const q = input.value.trim();
    if (q.length < 2) {
      results.replaceChildren();
      status.textContent = 'Busca en tareas, eventos y movimientos';
      return;
    }
    try {
      const [r] = await Promise.all([api(`search?q=${encodeURIComponent(q)}`), loadFinance()]);
      if (turn !== last) return; // ya se ha escrito otra cosa
      const n = r.tasks.total + r.events.total + r.transactions.total;
      status.textContent = n === 0 ? `Nada con «${q}»` : n === 1 ? '1 resultado' : `${n} resultados`;
      mount(
        results,
        section('Tareas', r.tasks, (t) => taskRow(t, { showDate: true })),
        section('Eventos', r.events, (e) => eventRow(e, { showDate: true })),
        section('Movimientos', r.transactions, (t) => transactionRow(t, { showDate: true }))
      );
    } catch (e) {
      if (turn === last) status.textContent = `No se pudo buscar: ${e.message}`;
    }
  };

  let timer;
  const input = h('input', {
    type: 'search',
    class: 'search-input',
    'aria-label': 'Buscar',
    placeholder: 'Ej.: dentista',
    maxlength: 100,
    autocomplete: 'off',
    enterkeyhint: 'search',
    oninput: () => {
      clearTimeout(timer);
      timer = setTimeout(run, 200);
    },
    onkeydown: (e) => e.key === 'Enter' && input.blur(), // esconde el teclado del móvil
  });
  input.refresh = run;
  mount(root, input, status, results);
  input.focus();
}
