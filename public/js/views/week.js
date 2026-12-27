// Semana de un vistazo, con cada cosa subrayada en su color, y la tabla de lo que se repite.
import { h, icon, mount, eur, todayStr, addDays, parseYmd, cap, WEEKDAYS, WEEKDAYS_LONG } from '../ui.js';
import { catColor, catName } from '../state.js';
import { taskCheck } from '../task-item.js';
import { openTaskEditor } from '../task-editor.js';
import { loadDays, localIso } from '../days.js';

const mondayOf = (d) => addDays(d, -((parseYmd(d).getDay() + 6) % 7));
const fmt = (d, opts) => parseYmd(d).toLocaleDateString('es-ES', opts);

let monday = null;
window.addEventListener('hashchange', () => (monday = null));

export async function renderWeek(root, { tabs, notice, openEvent }) {
  monday ??= mondayOf(todayStr());
  const from = monday;
  const to = addDays(from, 6);
  const { byDay } = await loadDays(from, to);
  if (from !== monday) return; // ya se ha pasado a otra semana
  const go = (n) => {
    monday = addDays(monday, n);
    renderWeek(root, { tabs, notice, openEvent });
  };

  const mark = (color, text, time, props) =>
    h(props.href ? 'a' : 'button', { type: props.href ? undefined : 'button', class: `mark${props.done ? ' is-done' : ''}`, style: { '--cat': color }, href: props.href, onclick: props.onclick }, h('span', {}, time ? `${text}, ${time.replace(/^0/, '')}` : text, props.sr && h('span', { class: 'sr-only' }, `, ${props.sr}`)));

  const dayRow = ([d, x]) => {
    const items = [
      ...x.events.map((e) => ({ at: e.all_day ? '' : localIso(e.start).slice(11), el: (at) => mark(e.color, e.title, at, { sr: e.calendar_name, onclick: () => openEvent(e) }) })),
      ...x.tasks.map((o) => ({ at: o.allDay ? '' : o.start.slice(11), el: (at) => mark(catColor(o.task.category_id), o.task.title, at, { sr: `${catName(o.task.category_id)}${o.done ? ', hecha' : ''}`, done: o.done, onclick: () => openTaskEditor(o.task, { occurrenceDate: o.date }) }) })),
      ...x.fixed.map((f) => ({ at: '', el: () => mark('#9aa3a0', f.name, eur(f.amount), { href: '#ahorro/fijos' }) })),
    ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    return h('li', { class: `week-day${d === todayStr() ? ' is-today' : ''}` }, h('h2', {}, cap(fmt(d, { weekday: 'long', day: 'numeric' })), d === todayStr() && h('span', {}, 'Hoy')), h('div', { class: 'marks' }, items.length ? items.map((i) => i.el(i.at)) : h('p', {}, 'Libre')));
  };

  // Una fila por tarea que se repite; solo hay casilla los días que toca.
  const habits = new Map();
  [...byDay.values()].forEach((x, i) => {
    for (const o of x.tasks) {
      if (!o.task.recurrence) continue;
      if (!habits.has(o.task.id)) habits.set(o.task.id, { task: o.task, days: Array(7).fill(null) });
      habits.get(o.task.id).days[i] = o;
    }
  });

  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  mount(
    root,
    h(
      'section',
      { class: 'cover week-nav', 'aria-label': 'Semana' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Semana anterior', onclick: () => go(-7) }, icon('left')),
      h('p', { class: 'cover-sub', 'aria-live': 'polite' }, `Del ${fmt(from, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'long' })} al ${fmt(to, { day: 'numeric', month: 'long' })}`),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Semana siguiente', onclick: () => go(7) }, icon('right'))
    ),
    tabs,
    h('ul', { class: 'week' }, [...byDay].map(dayRow)),
    habits.size > 0 &&
      h(
        'table',
        { class: 'habits' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Lo que se repite'), WEEKDAYS.map((w, i) => h('th', { scope: 'col' }, h('abbr', { title: WEEKDAYS_LONG[i] }, w))))),
        h('tbody', {}, [...habits.values()].map(({ task, days }) => h('tr', { style: { '--cat': catColor(task.category_id) } }, h('th', { scope: 'row' }, task.title), days.map((o) => h('td', {}, o && taskCheck(task, o.date, o.done))))))
      ),
    notice
  );
}
