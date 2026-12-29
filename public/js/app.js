// Arranque y navegación por #hash.
import './date-input.js';
import { h, $, api } from './ui.js';
import { loadCategories, onChange, connectLive } from './state.js';
import { openTaskEditor } from './task-editor.js';
import { renderToday } from './views/today.js';
import { renderCalendar, refreshCalendar } from './views/calendar.js';
import { renderBoard } from './views/board.js';
import { renderCategories } from './views/categories.js';
import { renderFinance, openTransactionEditor, financeData } from './views/finance.js';
import { renderHabits, openHabitEditor } from './views/habits.js';
import { renderSettings } from './views/settings.js';
import { renderSearch } from './views/search.js';
import { renderImport } from './views/import.js';
import { initPush } from './push.js';

const ROUTES = {
  hoy: { title: 'Hoy', render: (root) => renderToday(root), areas: ['tasks', 'calendar', 'finance', 'habits'] },
  calendario: { title: 'Calendario', render: (root, sub) => renderCalendar(root, sub), areas: ['tasks', 'calendar', 'finance'] },
  tablero: { title: 'Tablero', render: (root) => renderBoard(root), areas: ['tasks'], nav: 'mas' },
  ahorro: { title: 'Ahorro', render: (root, sub) => renderFinance(root, sub), areas: ['finance'], nav: 'ahorro' },
  habitos: { title: 'Mis hábitos', render: (root) => renderHabits(root), areas: ['habits', 'tasks'], nav: 'mas' },
  mas: { title: 'Más', render: (root, _sub, params) => renderCategories(root, params), areas: ['tasks'] },
  buscar: { title: 'Buscar', render: (root) => renderSearch(root), areas: ['tasks', 'calendar', 'finance'] },
  importar: { title: 'Desde ChatGPT', render: (root) => renderImport(root), areas: [], nav: 'mas' },
  ajustes: { title: 'Ajustes', render: (root, _sub, params) => renderSettings(root, params), areas: ['calendar'], nav: 'mas' },
};

const main = $('#view');
let current = null;

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || 'hoy';
  const [path, query = ''] = raw.split('?');
  const [name, sub] = path.split('/');
  return { name: ROUTES[name] ? name : 'hoy', sub, params: new URLSearchParams(query) };
}

async function render({ quiet = false } = {}) {
  const r = parseHash();
  const route = ROUTES[r.name];
  current = r;
  document.title = `${route.title} · Nicole Organizada`;
  $('#page-title').textContent = route.title;
  for (const a of document.querySelectorAll('.nav-item')) {
    const on = a.dataset.route === (route.nav ?? r.name);
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  main.dataset.view = r.name;
  if (!quiet) {
    main.classList.add('is-loading');
    window.scrollTo(0, 0);
  }
  try {
    await route.render(main, r.sub, r.params);
  } catch (e) {
    main.replaceChildren(h('p', { class: 'notice is-error' }, 'No se pudo cargar: ', e.message));
  } finally {
    main.classList.remove('is-loading');
  }
  // Enlaces desde notificaciones: #hoy?tarea=ID abre la tarea.
  const taskId = r.params.get('tarea');
  if (taskId) {
    history.replaceState(null, '', `#${r.name}`);
    api(`tasks/${taskId}`).then(({ task }) => openTaskEditor(task, { occurrenceDate: r.params.get('fecha') })).catch(() => {});
  }
}

window.addEventListener('hashchange', () => render());

onChange((area) => {
  if (!current) return;
  if (current.name === 'calendario' && current.sub === 'mes') return refreshCalendar();
  if (ROUTES[current.name].areas.includes(area)) {
    if (current.name === 'ahorro') renderFinance(main, null, true).catch(() => {});
    else render({ quiet: true });
  }
});

// Al volver a la app, la línea de «ahora» (y el día) se ponen al día.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && current?.name === 'hoy') render({ quiet: true });
});

$('#fab').addEventListener('click', async () => {
  if (current?.name === 'ahorro') {
    const data = financeData() ?? (await api('finance'));
    openTransactionEditor({}, data);
  } else if (current?.name === 'habitos') {
    openHabitEditor();
  } else {
    openTaskEditor({ status: 'todo' });
  }
});

// Atajo: "n" para nueva tarea (en ordenador).
document.addEventListener('keydown', (e) => {
  if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !/input|textarea|select/i.test(document.activeElement.tagName) && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    $('#fab').click();
  }
});

async function start() {
  await loadCategories();
  connectLive();
  await render();
  initPush().catch((e) => console.warn('push', e));
}

start().catch((e) => window.showLoadError(e.message));
