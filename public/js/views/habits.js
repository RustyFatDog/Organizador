// Hábitos: avance de la semana, avance por área, energía y la cuadrícula para marcar.
import { h, svg, icon, mount, api, attempt, sheet, field, confirmDialog, toast, todayStr, addDays, mondayOf, parseYmd, dayLabel, WEEKDAYS, WEEKDAYS_LONG } from '../ui.js';
import { state, emit, catColor, catName } from '../state.js';
import { hbarList } from '../charts.js';

const ENERGY = ['Muy baja', 'Baja', 'Normal', 'Alta', 'Muy alta'];
const pct = ({ done, target }) => (target ? Math.round((done / target) * 100) : 0);
const fmt = (d, opts) => parseYmd(d).toLocaleDateString('es-ES', opts);

let monday = null;
let energyDay = null; // día elegido en «Mi energía»
window.addEventListener('hashchange', () => (monday = energyDay = null));

export function openHabitEditor(habit) {
  const name = h('input', { type: 'text', value: habit?.name ?? '', maxlength: 80, required: true, placeholder: 'Ej.: Leer 10 páginas' });
  const perWeek = h('select', {}, WEEKDAYS.map((_, i) => h('option', { value: i + 1, selected: i + 1 === (habit?.per_week ?? 3) }, i === 0 ? '1 día' : i === 6 ? 'Todos los días' : `${i + 1} días`)));
  const area = h('select', {}, h('option', { value: '' }, 'Ninguna'), state.categories.map((c) => h('option', { value: c.id, selected: c.id === habit?.category_id }, c.name)));
  const weekly = h('input', { type: 'checkbox', checked: !habit?.until });
  const { close } = sheet(
    habit ? 'Editar hábito' : 'Nuevo hábito',
    h(
      'form',
      {
        class: 'stack',
        onsubmit: async (e) => {
          e.preventDefault();
          const body = { name: name.value, per_week: Number(perWeek.value), category_id: Number(area.value) || null, weekly: weekly.checked };
          if (await attempt(() => (habit ? api(`habits/${habit.id}`, { method: 'PUT', body }) : api('habits', { method: 'POST', body })))) {
            emit('habits');
            close();
          }
        },
      },
      field('Nombre', name),
      field('Días por semana', perWeek),
      field('Categoría', area),
      h('label', { class: 'check' }, weekly, h('span', {}, 'Todas las semanas', h('span', { class: 'muted small block' }, 'Si lo quitas, solo cuenta esta semana.'))),
      h(
        'div',
        { class: 'row between sheet-actions' },
        habit
          ? h(
              'button',
              {
                type: 'button',
                class: 'btn danger ghost',
                onclick: async () => {
                  if (!(await confirmDialog(`¿Borrar "${habit.name}"? También se borran todas sus marcas.`))) return;
                  if (!(await attempt(() => api(`habits/${habit.id}`, { method: 'DELETE' })))) return;
                  emit('habits');
                  close();
                  toast('Hábito borrado');
                },
              },
              'Borrar'
            )
          : h('span'),
        h('button', { type: 'submit', class: 'btn primary' }, habit ? 'Guardar' : 'Crear hábito')
      )
    )
  );
  if (!habit) setTimeout(() => name.focus(), 50);
}

/** Botón que cambia al tocarlo; al recargar los datos se corrige solo si no se pudo guardar. */
const toggle = (attrs, on, save, ...children) =>
  h(
    'button',
    {
      type: 'button',
      'aria-pressed': String(on),
      ...attrs,
      onclick: async (e) => {
        e.currentTarget.setAttribute('aria-pressed', String(!on));
        await attempt(() => save(!on));
        emit('habits');
      },
    },
    children
  );

export async function renderHabits(root) {
  const today = todayStr();
  monday ??= mondayOf(today);
  const from = monday;
  const to = addDays(from, 6);
  const { habits, total, areas, energy } = await api(`habits?from=${from}`);
  if (from !== monday) return; // ya se ha pasado a otra semana
  const go = (n) => {
    monday = addDays(monday, n);
    energyDay = null;
    renderHabits(root);
  };
  const days = WEEKDAYS.map((_, i) => addDays(from, i));

  const ring = h(
    'section',
    { class: 'card pad habits-week' },
    h('h2', { class: 'card-title' }, to < today ? 'Esa semana' : 'Esta semana'),
    svg(
      'svg',
      { class: 'ring', viewBox: '0 0 120 120', role: 'img', 'aria-label': `${pct(total)} % de la semana` },
      svg('circle', { cx: 60, cy: 60, r: 52 }),
      total.done > 0 && svg('circle', { class: 'ring-done', cx: 60, cy: 60, r: 52, pathLength: 100, 'stroke-dasharray': `${pct(total)} 100`, transform: 'rotate(-90 60 60)' }),
      svg('text', { x: 60, y: 69, 'text-anchor': 'middle' }, `${pct(total)} %`)
    ),
    h('p', { class: 'muted small' }, `${total.done} de ${total.target} marcas`)
  );

  const byArea = h(
    'section',
    { class: 'card pad habits-areas' },
    h('h2', { class: 'card-title' }, 'Por área'),
    hbarList(areas.map((a) => ({ label: catName(a.category_id), color: catColor(a.category_id), value: pct(a), max: 100 })), { format: (v) => `${v} %` })
  );

  const energyCard = () => {
    const day = energyDay ?? (to < today ? to : today);
    const pick = (d) => {
      energyDay = d;
      card.replaceWith((card = energyCard()));
      card.querySelector(`[data-key="energia-${d}"]`).focus({ preventScroll: true });
    };
    return h(
      'section',
      { class: 'card pad habits-energy' },
      h('h2', { class: 'card-title' }, 'Mi energía'),
      h(
        'div',
        { class: 'energy-days', role: 'group', 'aria-label': 'Elegir día' },
        days.map((d, i) =>
          h(
            'button',
            { type: 'button', class: 'energy-day', 'data-key': `energia-${d}`, 'aria-pressed': String(d === day), disabled: d > today, 'aria-label': `${WEEKDAYS_LONG[i]}: ${energy[d] ? ENERGY[energy[d] - 1] : 'sin apuntar'}`, onclick: () => pick(d) },
            h('span', { class: 'energy-bar' }, energy[d] && h('i', { style: { height: `${energy[d] * 20}%` } })),
            h('span', {}, WEEKDAYS[i])
          )
        )
      ),
      h('p', { class: 'small' }, day === today ? '¿Cuánta energía tienes hoy?' : `¿Cuánta energía tuviste? ${dayLabel(day)}`),
      h(
        'div',
        { class: 'energy-levels' },
        ENERGY.map((label, i) => toggle({ class: 'energy-level', 'data-key': `nivel-${i}`, 'aria-label': label }, energy[day] === i + 1, (on) => api('energy', { method: 'PUT', body: { date: day, level: on ? i + 1 : null } }), i + 1))
      ),
      h('div', { class: 'row between muted small', 'aria-hidden': 'true' }, h('span', {}, ENERGY[0]), h('span', {}, ENERGY[4]))
    );
  };
  let card = energyCard();

  const habitRow = (x) =>
    h(
      'li',
      { class: 'habit-row', style: { '--cat': catColor(x.category_id) } },
      h('button', { type: 'button', class: 'habit-name', 'data-key': `habito-${x.id}`, 'aria-label': `${x.name}, ${x.days.length} de ${x.per_week}${x.until ? ', una sola semana' : ''}. Editar`, onclick: () => openHabitEditor(x) }, h('span', {}, x.name, x.until && h('span', { class: 'muted small block' }, 'Una sola semana')), h('span', { class: x.days.length >= x.per_week ? 'habit-count is-met' : 'habit-count' }, `${x.days.length}/${x.per_week}`)),
      h(
        'div',
        { class: 'habit-marks' },
        days.map((d, i) =>
          toggle(
            { class: 'habit-mark', 'data-key': `${x.id}-${d}`, disabled: d > today, 'aria-label': `${x.name}, ${WEEKDAYS_LONG[i]}` },
            x.days.includes(d),
            (done) => api(`habits/${x.id}/done`, { method: 'POST', body: { date: d, done } }),
            h('span', {}, h('b', {}, WEEKDAYS[i]), icon('heart'))
          )
        )
      )
    );

  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const focused = root.contains(document.activeElement) && document.activeElement.dataset.key;
  mount(
    root,
    h(
      'section',
      { class: 'month-nav', 'aria-label': 'Semana' },
      h('button', { type: 'button', class: 'icon-btn', 'data-key': 'antes', 'aria-label': 'Semana anterior', onclick: () => go(-7) }, icon('left')),
      h('strong', { 'aria-live': 'polite' }, `${fmt(from, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })} – ${fmt(to, { day: 'numeric', month: sameMonth ? 'long' : 'short' })}`),
      h('button', { type: 'button', class: 'icon-btn', 'data-key': 'despues', 'aria-label': 'Semana siguiente', disabled: to >= today, onclick: () => go(7) }, icon('right'))
    ),
    h(
      'div',
      { class: 'habits-page' },
      habits.length > 0 && ring,
      h(
        'section',
        { class: 'card pad habits-grid' },
        h('h2', { class: 'card-title' }, 'Marca tu semana'),
        habits.length ? h('ul', {}, habits.map(habitRow)) : h('p', { class: 'muted' }, to < today ? 'Esta semana aún no tenías hábitos.' : 'Empieza con dos o tres hábitos y marca cada día que los cumplas.'),
        h('button', { type: 'button', class: 'btn ghost block', onclick: () => openHabitEditor() }, '+ Nuevo hábito')
      ),
      card,
      habits.length > 0 && byArea
    )
  );
  if (focused) root.querySelector(`[data-key="${focused}"]`)?.focus({ preventScroll: true });
}
