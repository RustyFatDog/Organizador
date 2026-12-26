// Vista "Hoy": atrasadas, hoy, próximos 7 días y tareas sin fecha.
import { h, icon, svg, mount, api, eur, todayStr, addDays, dayLabel, parseYmd } from '../ui.js';
import { catColor } from '../state.js';
import { taskRow, eventRow } from '../task-item.js';
import { openTaskEditor } from '../task-editor.js';

function eventDays(ev) {
  // Días (locales) que ocupa un evento.
  if (ev.all_day) {
    const out = [];
    for (let d = ev.start; d < ev.end; d = addDays(d, 1)) out.push(d);
    return out;
  }
  const s = new Date(ev.start);
  const e = new Date(new Date(ev.end).getTime() - 1);
  const out = [];
  for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d <= e; d.setDate(d.getDate() + 1)) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  return out.length ? out : [ev.start.slice(0, 10)];
}

export async function renderToday(root) {
  const t = todayStr();
  const to = addDays(t, 7);
  const [agenda, cal, undated] = await Promise.all([
    api(`agenda?from=${t}&to=${to}&overdue=1`),
    api(`/api/calendars/events?from=${t}&to=${to}`).catch(() => ({ events: [] })),
    api('tasks?undated=1'),
  ]);

  const byDay = new Map();
  for (let d = t; d <= to; d = addDays(d, 1)) byDay.set(d, { tasks: [], events: [], fixed: [] });
  for (const o of agenda.occurrences) byDay.get(o.date)?.tasks.push(o);
  for (const ev of cal.events) for (const d of eventDays(ev)) byDay.get(d)?.events.push(ev);
  for (const f of agenda.fixed) byDay.get(f.date)?.fixed.push(f);

  const todayData = byDay.get(t);
  const doneToday = todayData.tasks.filter((o) => o.done).length;
  const totalToday = todayData.tasks.length;

  const fixedRow = (f) =>
    h(
      'li',
      { class: 'event-row fixed-row' },
      icon('card'),
      h('a', { class: 'task-main', href: '#ahorro/fijos' }, h('span', { class: 'task-title' }, f.name), h('span', { class: 'task-meta' }, h('span', {}, f.kind === 'expense' ? 'Pago' : 'Cobro', ' · ', eur(f.amount))))
    );

  const dayBlock = (d, data, { big = false } = {}) => {
    const items = [
      ...data.events.filter((e) => e.all_day).map(eventRow),
      ...data.fixed.map(fixedRow),
      ...data.tasks.filter((o) => o.allDay).map((o) => taskRow(o)),
      // Con hora: tareas y eventos mezclados por hora.
      ...[...data.tasks.filter((o) => !o.allDay).map((o) => ({ at: o.start, el: () => taskRow(o) })), ...data.events.filter((e) => !e.all_day).map((e) => ({ at: localIso(e.start), el: () => eventRow(e) }))]
        .sort((a, b) => (a.at < b.at ? -1 : 1))
        .map((x) => x.el()),
    ];
    if (!items.length && !big) return null;
    return h(
      'section',
      { class: 'day-block', id: `dia-${d}` },
      h('h2', { class: big ? 'day-title big' : 'day-title' }, big ? 'Para hoy' : dayLabel(d)),
      items.length
        ? h('ul', { class: 'list' }, items)
        : h('p', { class: 'empty' }, 'Nada para hoy. ', h('button', { type: 'button', class: 'link', onclick: () => openTaskEditor({ due_date: d }) }, 'Añadir una tarea'))
    );
  };

  const pct = totalToday ? Math.round((doneToday / totalToday) * 100) : 0;
  const date = parseYmd(t).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  const summary = !totalToday ? 'Sin tareas para hoy' : doneToday === totalToday ? 'Todo hecho por hoy' : doneToday ? `${doneToday} de ${totalToday} tareas hechas` : totalToday === 1 ? '1 tarea por hacer' : `${totalToday} tareas por hacer`;
  const hero = h(
    'section',
    { class: 'today-hero', 'aria-label': 'Resumen de hoy' },
    h('div', { class: 'grow' }, h('p', { class: 'hero-date' }, date), h('p', { class: 'hero-sub' }, summary)),
    totalToday > 0 &&
      h(
        'div',
        { class: 'ring', role: 'progressbar', 'aria-label': 'Tareas de hoy hechas', 'aria-valuemin': 0, 'aria-valuemax': totalToday, 'aria-valuenow': doneToday },
        svg('svg', { viewBox: '0 0 36 36', 'aria-hidden': 'true' }, svg('circle', { cx: 18, cy: 18, r: 15.5 }), pct > 0 && svg('circle', { class: 'ring-value', cx: 18, cy: 18, r: 15.5, pathLength: 100, 'stroke-dasharray': `${pct} 100` })),
        h('span', {}, `${pct} %`)
      )
  );

  // Tira de la semana: un trazo por cada cosa del día (máximo 4); al tocar un día se baja hasta él.
  const strip = h(
    'div',
    { class: 'week-strip', role: 'group', 'aria-label': 'Próximos 7 días' },
    [...byDay].slice(0, 7).map(([d, x]) => {
      const colors = [...x.tasks.filter((o) => !o.done).map((o) => catColor(o.task.category_id)), ...x.events.map((e) => e.color), ...x.fixed.map(() => 'var(--muted)')];
      const day = parseYmd(d);
      return h(
        'button',
        {
          type: 'button',
          class: `strip-day${d === t ? ' is-today' : ''}`,
          disabled: !colors.length && d !== t,
          'aria-label': `${day.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })}: ${colors.length || 'nada'} pendiente${colors.length === 1 ? '' : 's'}`,
          onclick: () => document.getElementById(`dia-${d}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }),
        },
        h('span', { class: 'strip-wd' }, day.toLocaleDateString('es-ES', { weekday: 'short' })),
        h('span', { class: 'strip-num' }, day.getDate()),
        h('span', { class: 'strip-dots' }, colors.slice(0, 4).map((c) => h('i', { style: { background: c } })))
      );
    })
  );

  const upcoming = [];
  for (let d = addDays(t, 1); d <= to; d = addDays(d, 1)) upcoming.push(dayBlock(d, byDay.get(d)));

  const undatedPending = undated.tasks.filter((x) => x.status !== 'done');

  const overdueOpen = root.querySelector('.overdue')?.open;
  mount(
    root,
    h('div', { class: 'planner' }, hero, strip),
    agenda.overdue.length > 0 &&
      h(
        'details',
        { class: 'overdue', open: overdueOpen },
        h('summary', {}, icon('alert'), h('span', { class: 'grow' }, agenda.overdue.length === 1 ? '1 tarea atrasada' : `${agenda.overdue.length} tareas atrasadas`), icon('right')),
        h('ul', { class: 'list' }, agenda.overdue.map((task) => taskRow(task, { showDate: true })))
      ),
    dayBlock(t, todayData, { big: true }),
    upcoming.some(Boolean) && h('h2', { class: 'section-title' }, 'Próximos días'),
    upcoming,
    undatedPending.length > 0 && h('section', { class: 'day-block' }, h('h2', { class: 'day-title' }, 'Sin fecha'), h('ul', { class: 'list' }, undatedPending.map((task) => taskRow(task)))),
    h('a', { class: 'btn block chatgpt-link', href: '#importar' }, icon('note'), 'Organizar mis tareas con ChatGPT')
  );
}

function localIso(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
