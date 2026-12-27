// Vista "Hoy": el día elegido por horas, lo que no tiene hora y las tareas sin fecha.
import { h, icon, mount, api, eur, todayStr, addDays, dayLabel, parseYmd, cap } from '../ui.js';
import { catColor, catName } from '../state.js';
import { taskRow, eventRow, taskCheck } from '../task-item.js';
import { openTaskEditor } from '../task-editor.js';
import { loadDays, localIso } from '../days.js';
import { hourRows, minutesIn } from '../hours.js';

let selected = null; // día elegido en la tira; al cambiar de sección se vuelve a hoy
window.addEventListener('hashchange', () => (selected = null));

const fixedRow = (f) =>
  h(
    'li',
    { class: 'event-row fixed-row' },
    icon('card'),
    h('a', { class: 'task-main', href: '#ahorro/fijos' }, h('span', { class: 'task-title' }, f.name), h('span', { class: 'task-meta' }, h('span', {}, f.kind === 'expense' ? 'Pago' : 'Cobro', ' · ', eur(f.amount))))
  );

function hourRow(d, { time, item, during }) {
  if (!item) {
    return h(
      'li',
      { class: `hour${during ? ' is-busy' : ''}`, style: { '--cat': during?.color } },
      h('button', { type: 'button', class: 'hour-main', 'aria-label': `Añadir una tarea a las ${time}`, onclick: () => openTaskEditor({ due_date: d, due_time: time.padStart(5, '0') }) }, h('span', { class: 'hour-time' }, time))
    );
  }
  const { occ, ev } = item;
  const body = [
    h('span', { class: 'hour-time' }, time),
    h('span', { class: 'hour-title' }, occ ? occ.task.title : ev.title, h('span', { class: 'sr-only' }, `, ${occ ? catName(occ.task.category_id) : ev.calendar_name}`)),
    occ?.task.priority === 1 && h('span', { class: 'prio-flag', role: 'img', 'aria-label': 'Prioridad alta' }, icon('flag')),
    ev && icon('calendar'),
  ];
  return h(
    'li',
    { class: `hour is-busy${occ?.done ? ' is-done' : ''}`, style: { '--cat': item.color } },
    occ ? h('button', { type: 'button', class: 'hour-main', onclick: () => openTaskEditor(occ.task, { occurrenceDate: occ.date }) }, body) : h('div', { class: 'hour-main' }, body),
    occ && taskCheck(occ.task, occ.date, occ.done)
  );
}

export async function renderToday(root) {
  const t = todayStr();
  const [{ byDay, overdue }, undated] = await Promise.all([loadDays(t, addDays(t, 6)), api('tasks?undated=1')]);
  const overdueOpen = root.querySelector('.overdue')?.open;
  const undatedPending = undated.tasks.filter((x) => x.status !== 'done');

  const draw = () => {
    const day = byDay.has(selected) ? selected : t;
    const data = byDay.get(day);
    const date = parseYmd(day);
    const total = data.tasks.length;
    const done = data.tasks.filter((o) => o.done).length;
    const summary = !total ? 'Sin tareas' : done === total ? 'Todo hecho' : done ? `${done} de ${total} hechas` : total === 1 ? '1 tarea' : `${total} tareas`;
    const untimed = [...data.events.filter((e) => e.all_day).map(eventRow), ...data.fixed.map(fixedRow), ...data.tasks.filter((o) => o.allDay).map((o) => taskRow(o))];
    const timed = [
      ...data.tasks.filter((o) => !o.allDay).map((o) => ({ occ: o, color: catColor(o.task.category_id), from: minutesIn(day, o.start), to: minutesIn(day, o.end) })),
      ...data.events.filter((e) => !e.all_day).map((e) => ({ ev: e, color: e.color, from: minutesIn(day, localIso(e.start)), to: minutesIn(day, localIso(e.end)) })),
    ];

    document.querySelector('#page-title').textContent = cap(date.toLocaleDateString('es-ES', { weekday: 'long' }));
    mount(
      root,
      h(
        'section',
        { class: 'cover', 'aria-label': 'Resumen del día' },
        h(
          'p',
          { class: 'cover-sub' },
          h('span', {}, date.toLocaleDateString('es-ES', { day: 'numeric', month: 'long' }), ' · ', summary),
          untimed.length > 0 && h('button', { type: 'button', class: 'cover-link', onclick: () => document.getElementById('sin-hora').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, `${untimed.length} sin hora`)
        ),
        h(
          'div',
          { class: 'week-strip', role: 'group', 'aria-label': 'Elegir día' },
          [...byDay].map(([d, x]) => {
            const colors = [...x.tasks.filter((o) => !o.done).map((o) => catColor(o.task.category_id)), ...x.events.map((e) => e.color), ...x.fixed.map(() => '#9aa3a0')];
            const wd = parseYmd(d);
            return h(
              'button',
              {
                type: 'button',
                class: 'strip-day',
                'aria-pressed': String(d === day),
                'aria-label': `${d === t ? 'Hoy, ' : ''}${wd.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })}: ${colors.length || 'nada'} pendiente${colors.length === 1 ? '' : 's'}`,
                onclick: () => {
                  selected = d;
                  draw();
                  root.querySelector('.strip-day[aria-pressed="true"]').focus({ preventScroll: true });
                },
              },
              h('span', { class: 'strip-wd' }, d === t ? 'hoy' : wd.toLocaleDateString('es-ES', { weekday: 'short' })),
              h('span', { class: 'strip-num' }, wd.getDate()),
              h('span', { class: 'strip-dots' }, colors.slice(0, 3).map((c) => h('i', { style: { '--cat': c } })))
            );
          })
        )
      ),
      day === t &&
        overdue.length > 0 &&
        h(
          'details',
          { class: 'overdue', open: overdueOpen },
          h('summary', {}, icon('alert'), h('span', { class: 'grow' }, overdue.length === 1 ? '1 tarea atrasada' : `${overdue.length} tareas atrasadas`), icon('right')),
          h('ul', { class: 'list' }, overdue.map((task) => taskRow(task, { showDate: true })))
        ),
      h('ul', { class: 'hours', 'aria-label': `${dayLabel(day)}, por horas` }, hourRows(timed).map((r) => hourRow(day, r))),
      untimed.length > 0 && h('section', { class: 'day-block', id: 'sin-hora' }, h('h2', { class: 'day-title' }, 'Sin hora'), h('ul', { class: 'list' }, untimed)),
      undatedPending.length > 0 && h('section', { class: 'day-block' }, h('h2', { class: 'day-title' }, 'Sin fecha'), h('ul', { class: 'list' }, undatedPending.map((task) => taskRow(task)))),
      h('a', { class: 'btn block chatgpt-link', href: '#importar' }, icon('note'), 'Organizar mis tareas con ChatGPT')
    );
  };
  draw();
}
