// Semana de un vistazo: una cinta por día (al tocarla se despliega) y lo que se repite.
import { h, icon, mount, eur, todayStr, addDays, parseYmd, WEEKDAYS, WEEKDAYS_LONG } from '../ui.js';
import { catColor, catName } from '../state.js';
import { taskCheck } from '../task-item.js';
import { openTaskEditor } from '../task-editor.js';
import { loadDays, localIso } from '../days.js';
import { trackRange } from '../hours.js';
import { timedItems, track, trackAxis } from '../track.js';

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
  const open = new Set([...root.querySelectorAll('.week-day[open]')].map((el) => el.dataset.day));

  const mark = (color, text, time, props) =>
    h(props.href ? 'a' : 'button', { type: props.href ? undefined : 'button', class: `mark${props.done ? ' is-done' : ''}`, style: { '--cat': color }, href: props.href, onclick: props.onclick }, h('span', {}, time ? `${text}, ${time.replace(/^0/, '')}` : text, props.sr && h('span', { class: 'sr-only' }, `, ${props.sr}`)));

  const timed = new Map([...byDay].map(([d, x]) => [d, timedItems(d, x)]));
  const range = trackRange([...timed.values()].flat());

  const dayRow = ([d, x]) => {
    const items = [
      ...x.events.map((e) => ({ at: e.all_day ? '' : localIso(e.start).slice(11), text: e.title, el: (at) => mark(e.color, e.title, at, { sr: e.calendar_name, onclick: () => openEvent(e) }) })),
      ...x.tasks.map((o) => ({ at: o.allDay ? '' : o.start.slice(11), text: o.task.title, el: (at) => mark(catColor(o.task.category_id), o.task.title, at, { sr: `${catName(o.task.category_id)}${o.done ? ', hecha' : ''}`, done: o.done, onclick: () => openTaskEditor(o.task, { occurrenceDate: o.date }) }) })),
      ...x.fixed.map((f) => ({ at: '', text: f.name, el: () => mark('#9aa3a0', f.name, eur(f.amount), { href: '#ahorro/fijos' }) })),
    ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    return h(
      'li',
      {},
      h(
        'details',
        { class: `week-day${d === todayStr() ? ' is-today' : ''}`, 'data-day': d, open: open.has(d) },
        h(
          'summary',
          {},
          h('span', { class: 'week-date' }, h('span', {}, fmt(d, { weekday: 'short' })), h('strong', {}, parseYmd(d).getDate()), d === todayStr() && h('span', { class: 'sr-only' }, ', hoy')),
          h('span', { class: 'week-body' }, track(timed.get(d), range), h('span', { class: 'week-text' }, items.length ? items.map((i) => i.text).join(', ') : 'Nada apuntado'))
        ),
        h('div', { class: 'marks' }, items.length ? items.map((i) => i.el(i.at)) : h('button', { type: 'button', class: 'link', onclick: () => openTaskEditor({ due_date: d }) }, 'Añadir una tarea'))
      )
    );
  };

  // Una fila por tarea que se repite; solo hay casilla los días que toca.
  const habits = new Map();
  [...byDay.values()].forEach((x, i) => {
    for (const o of x.tasks) {
      if (!o.task.recurrence) continue;
      if (!habits.has(o.task.id)) habits.set(o.task.id, { task: o.task, days: [] });
      habits.get(o.task.id).days.push([i, o]);
    }
  });
  const habitDay = ([i, o]) => {
    const box = taskCheck(o.task, o.date, o.done);
    box.dataset.letter = WEEKDAYS[i];
    box.ariaLabel += `, ${WEEKDAYS_LONG[i]}`;
    return box;
  };

  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  mount(
    root,
    tabs,
    h(
      'section',
      { class: 'month-nav', 'aria-label': 'Semana' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Semana anterior', onclick: () => go(-7) }, icon('left')),
      h('strong', { 'aria-live': 'polite' }, `${fmt(from, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })} – ${fmt(to, { day: 'numeric', month: sameMonth ? 'long' : 'short' })}`),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Semana siguiente', onclick: () => go(7) }, icon('right'))
    ),
    trackAxis(range),
    h('ul', { class: 'week' }, [...byDay].map(dayRow)),
    habits.size > 0 && h('section', { class: 'habits' }, h('h2', { class: 'day-title' }, 'Se repiten'), [...habits.values()].map(({ task, days }) => h('div', { class: 'habit', style: { '--cat': catColor(task.category_id) } }, h('span', { class: 'grow' }, task.title), h('div', { class: 'habit-days' }, days.map(habitDay))))),
    notice
  );
}
