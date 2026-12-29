// Vista "Hoy": el día elegido por horas, lo que no tiene hora y las tareas sin fecha.
import { h, icon, mount, api, eur, todayStr, addDays, mondayOf, dayLabel, parseYmd, cap, pad } from '../ui.js';
import { catColor, catName } from '../state.js';
import { taskRow, eventRow, taskCheck } from '../task-item.js';
import { openTaskEditor } from '../task-editor.js';
import { loadDays } from '../days.js';
import { clock, dayRows, lasts } from '../hours.js';
import { timedItems } from '../track.js';

let selected = null; // día elegido en la tira; al cambiar de sección se vuelve a hoy
window.addEventListener('hashchange', () => (selected = null));

const fixedRow = (f) =>
  h(
    'li',
    { class: 'event-row fixed-row' },
    icon('card'),
    h('a', { class: 'task-main', href: '#ahorro/fijos' }, h('span', { class: 'task-title' }, f.name), h('span', { class: 'task-meta' }, h('span', {}, f.kind === 'expense' ? 'Pago' : 'Cobro', ' · ', eur(f.amount))))
  );

function dayRow(day, { item, free, now, next }) {
  if (free) {
    return h(
      'li',
      {},
      h('button', { type: 'button', class: 'free', onclick: () => openTaskEditor({ due_date: day, due_time: `${pad(Math.floor(free.from / 60))}:${pad(free.from % 60)}` }) }, `${lasts(free.to - free.from)} libre`, h('span', { class: 'sr-only' }, `, desde las ${clock(free.from)}. Añadir una tarea`))
    );
  }
  if (!item) return h('li', { class: 'now' }, h('span', { class: 'slot-time' }, clock(now)), h('span', { class: 'now-text' }, next ? `${lasts(next.from - now)} hasta ${next.title}` : 'Nada más por hoy'));

  const { occ, ev, from, to } = item;
  const steps = occ?.task.subtasks ?? [];
  const meta = [lasts(to - from), occ ? catName(occ.task.category_id) : ev.calendar_name, steps.length > 0 && `${steps.filter((s) => s.done).length} de ${steps.length} pasos`].filter(Boolean).join(' · ');
  const body = [
    h('span', { class: 'grow' }, h('span', { class: 'slot-title' }, item.title), h('span', { class: 'slot-meta' }, meta)),
    occ?.task.priority === 1 && h('span', { role: 'img', 'aria-label': 'Prioridad alta' }, icon('flag')),
  ];
  return h(
    'li',
    { class: `slot${occ?.done ? ' is-done' : ''}${ev ? ' is-event' : ''}`, style: { '--cat': item.color } },
    h('span', { class: 'slot-time' }, clock(from)),
    h(
      'div',
      { class: 'slot-box', style: { minHeight: `${Math.min(120, Math.round(30 + (to - from) * 0.43))}px` } }, // el alto dice cuánto dura
      occ ? h('button', { type: 'button', class: 'slot-main', onclick: () => openTaskEditor(occ.task, { occurrenceDate: occ.date }) }, body) : h('div', { class: 'slot-main' }, body),
      occ && taskCheck(occ.task, occ.date, occ.done)
    )
  );
}

export async function renderToday(root) {
  const t = todayStr();
  const [{ byDay, overdue }, undated, { total: habits }] = await Promise.all([loadDays(t, addDays(t, 6)), api('tasks?undated=1'), api(`habits?from=${mondayOf(t)}`)]);
  const overdueOpen = root.querySelector('.overdue')?.hidden === false;
  const undatedPending = undated.tasks.filter((x) => x.status !== 'done');

  const draw = () => {
    const day = byDay.has(selected) ? selected : t;
    const data = byDay.get(day);
    const date = parseYmd(day);
    const total = data.tasks.length;
    const done = data.tasks.filter((o) => o.done).length;
    const summary = !total ? 'Sin tareas' : done === total ? 'Todo hecho' : [h('strong', {}, `${done} de ${total}`), ' hechas'];
    const untimed = [...data.events.filter((e) => e.all_day).map((e) => eventRow(e)), ...data.fixed.map(fixedRow), ...data.tasks.filter((o) => o.allDay).map((o) => taskRow(o))];
    const clockNow = new Date();
    const rows = dayRows(timedItems(day, data), day === t ? clockNow.getHours() * 60 + clockNow.getMinutes() : null);
    const late = day === t && overdue.length > 0 && h('ul', { class: 'list overdue', id: 'atrasadas', hidden: !overdueOpen }, overdue.map((task) => taskRow(task, { showDate: true })));

    document.querySelector('#page-title').textContent = `${cap(date.toLocaleDateString('es-ES', { weekday: 'long' }))} ${date.getDate()}`;
    mount(
      root,
      h(
        'section',
        { class: 'day-head', 'aria-label': 'Resumen del día' },
        h(
          'div',
          { class: 'row between' },
          h('p', {}, summary),
          late && h('button', { type: 'button', class: 'late', 'aria-expanded': String(!late.hidden), 'aria-controls': 'atrasadas', onclick: (e) => e.currentTarget.setAttribute('aria-expanded', String(!(late.hidden = !late.hidden))) }, overdue.length === 1 ? '1 atrasada' : `${overdue.length} atrasadas`)
        ),
        total > 0 &&
          h(
            'div',
            { class: 'ribbon', 'aria-hidden': 'true' },
            [...data.tasks].sort((a, b) => a.allDay - b.allDay).map((o) => h('i', { class: o.done ? 'is-done' : undefined, style: { flexGrow: o.allDay ? 30 : o.task.duration_min, '--cat': catColor(o.task.category_id) } }))
          ),
        late,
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
      rows.length
        ? h('ul', { class: 'slots', 'aria-label': `${dayLabel(day)}, por horas` }, rows.map((r) => dayRow(day, r)))
        : h('p', { class: 'empty' }, 'Nada con hora. ', h('button', { type: 'button', class: 'link', onclick: () => openTaskEditor({ due_date: day }) }, 'Añadir una tarea')),
      untimed.length > 0 && h('section', { class: 'day-block', id: 'sin-hora' }, h('h2', { class: 'day-title' }, 'Sin hora'), h('ul', { class: 'list' }, untimed)),
      undatedPending.length > 0 && h('section', { class: 'day-block' }, h('h2', { class: 'day-title' }, 'Sin fecha'), h('ul', { class: 'list' }, undatedPending.map((task) => taskRow(task)))),
      h('a', { class: 'btn block', href: '#habitos' }, icon('heart'), habits.target ? `Mis hábitos: ${habits.done} de ${habits.target} esta semana` : 'Mis hábitos'),
      h('a', { class: 'btn block chatgpt-link', href: '#importar' }, icon('note'), 'Organizar mis tareas con ChatGPT')
    );
  };
  draw();
}
