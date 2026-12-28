// Hoja para crear o editar una tarea.
import { h, icon, api, sheet, field, attempt, confirmDialog, toast, todayStr, pad, WEEKDAYS, PRIORITIES, describeRule } from './ui.js';
import { state, emit, catColor } from './state.js';
import { loadDays } from './days.js';
import { lasts, trackRange } from './hours.js';
import { timedItems, track, trackAxis } from './track.js';

const REMINDERS = [
  ['', 'Sin aviso'],
  ['0', 'A la hora'],
  ['5', '5 min antes'],
  ['15', '15 min antes'],
  ['30', '30 min antes'],
  ['60', '1 hora antes'],
  ['120', '2 horas antes'],
  ['1440', '1 día antes'],
];

/**
 * Abre el editor. task: tarea existente o valores iniciales ({ due_date, category_id, status... }).
 * occurrenceDate: si se abre desde una repetición concreta.
 */
export function openTaskEditor(task = {}, { occurrenceDate } = {}) {
  const isNew = !task.id;
  const t = {
    title: '',
    notes: '',
    category_id: state.categories[0]?.id ?? null,
    priority: 2,
    status: 'todo',
    due_date: todayStr(),
    due_time: '',
    duration_min: 60,
    recurrence: null,
    remind_min: null,
    sync_calendar: true,
    subtasks: [],
    ...task,
  };

  const title = h('input', { type: 'text', value: t.title, placeholder: 'Ej.: Ir a correr', required: true, maxlength: 200, autocomplete: 'off', class: 'title-input' });
  const notes = h('textarea', { rows: 2, placeholder: 'Notas (opcional)' }, t.notes);

  let catId = t.category_id;
  const category = h('div', { class: 'cat-buttons', role: 'radiogroup', 'aria-label': 'Categoría' });
  const renderCategory = () =>
    category.replaceChildren(
      ...[...state.categories, { id: null, name: 'Ninguna' }].map((c) =>
        h('button', { type: 'button', class: 'cat-button', role: 'radio', 'aria-checked': String(c.id === catId), style: { '--cat': catColor(c.id) }, onclick: () => ((catId = c.id), renderCategory(), drawDay()) }, c.name)
      )
    );
  const priority = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Prioridad' });
  let prio = t.priority;
  const renderPrio = () =>
    priority.replaceChildren(
      ...[1, 2, 3].map((p) =>
        h('button', { type: 'button', class: `seg prio-${p}${p === prio ? ' is-on' : ''}`, role: 'radio', 'aria-checked': String(p === prio), onclick: () => ((prio = p), renderPrio()) }, PRIORITIES[p])
      )
    );
  renderPrio();

  const hasDate = h('input', { type: 'checkbox', checked: Boolean(t.due_date) });
  const date = h('date-es', { value: t.due_date || todayStr() });
  const time = h('input', { type: 'time', value: t.due_time || '' });
  const duration = h(
    'select',
    {},
    [15, 30, 45, 60, 90, 120, 180, 240].map((m) => h('option', { value: m, selected: m === t.duration_min }, m < 60 ? `${m} min` : `${m / 60} h`.replace('.5', ',5')))
  );
  if (![15, 30, 45, 60, 90, 120, 180, 240].includes(t.duration_min)) duration.append(h('option', { value: t.duration_min, selected: true }, `${t.duration_min} min`));
  const remind = h('select', {}, REMINDERS.map(([v, l]) => h('option', { value: v, selected: String(t.remind_min ?? '') === v }, l)));
  const sync = h('input', { type: 'checkbox', checked: t.sync_calendar !== false });

  // La cinta del día elegido: lo que ya hay y dónde cae esta tarea.
  const dayTrack = h('div');
  const slider = h('input', { type: 'range', step: 15, 'aria-label': 'Hora de inicio' });
  const clash = h('p', { class: 'small', role: 'status' });
  const dayBox = h('div', { class: 'day-box' }, dayTrack, slider, clash);
  let others = null; // lo que ya hay ese día, sin contar esta tarea; null si no se sabe
  const drawDay = () => {
    const [hh, mm] = time.value.split(':').map(Number);
    const start = hh * 60 + mm;
    const mine = time.value ? { title: '', color: catColor(catId), from: start, to: Math.min(1440, start + Number(duration.value)), mine: true } : null;
    const all = [...(others ?? []), ...(mine ? [mine] : [])];
    const range = trackRange(all);
    dayTrack.replaceChildren(track(all, range), trackAxis(range));
    slider.min = range.lo;
    slider.max = Math.min(range.hi, 1425);
    slider.value = mine ? start : 720;
    slider.setAttribute('aria-valuetext', time.value || 'Sin hora');
    const hit = mine && others?.find((o) => o.from < mine.to && o.to > mine.from);
    clash.className = `small ${hit ? 'neg' : mine && others ? 'pos' : 'muted'}`;
    clash.textContent = !mine ? 'Sin hora. Mueve la barra para ponérsela.' : hit ? `Coincide con ${hit.title}` : `${others ? 'Hueco libre, dura' : 'Dura'} ${lasts(Number(duration.value))}`;
  };
  const loadDay = async () => {
    const day = date.value;
    others = null;
    drawDay();
    if (!day) return;
    const { byDay } = await loadDays(day, day).catch(() => ({ byDay: new Map() }));
    if (day !== date.value) return; // ya se ha elegido otro día
    others = byDay.has(day) ? timedItems(day, byDay.get(day)).filter((i) => !t.id || i.occ?.task.id !== t.id) : null;
    drawDay();
  };
  slider.addEventListener('input', () => {
    time.value = `${pad(Math.floor(slider.value / 60))}:${pad(slider.value % 60)}`;
    update();
  });
  duration.addEventListener('change', drawDay);
  date.addEventListener('change', loadDay);

  // Repetición
  const rule = t.recurrence ? { ...t.recurrence } : null;
  const freq = h(
    'select',
    {},
    [
      ['', 'No se repite'],
      ['daily', 'Cada día'],
      ['weekly', 'Cada semana'],
      ['monthly', 'Cada mes'],
      ['yearly', 'Cada año'],
    ].map(([v, l]) => h('option', { value: v, selected: (rule?.freq ?? '') === v }, l))
  );
  const interval = h('input', { type: 'number', min: 1, max: 99, value: rule?.interval ?? 1, inputmode: 'numeric', class: 'narrow' });
  const until = h('date-es', { value: rule?.until ?? '' });
  let weekdays = new Set(rule?.byweekday ?? []);
  const weekdayBox = h('div', { class: 'weekdays', role: 'group', 'aria-label': 'Días de la semana' });
  const renderWeekdays = () =>
    weekdayBox.replaceChildren(
      ...WEEKDAYS.map((d, i) =>
        h(
          'button',
          {
            type: 'button',
            class: `wd${weekdays.has(i) ? ' is-on' : ''}`,
            'aria-pressed': String(weekdays.has(i)),
            onclick: () => {
              weekdays.has(i) ? weekdays.delete(i) : weekdays.add(i);
              renderWeekdays();
            },
          },
          d
        )
      )
    );
  renderWeekdays();
  const ruleExtra = h('div', { class: 'stack' }, h('div', { class: 'row' }, h('span', {}, 'Cada'), interval, h('span', { class: 'muted', id: 'unit' })), weekdayBox, field('Hasta (opcional)', until));

  // Subtareas
  const subs = t.subtasks.map((s) => ({ ...s }));
  const subList = h('ul', { class: 'subtasks-edit' });
  const newSub = h('input', { type: 'text', placeholder: 'Añadir paso…', maxlength: 200 });
  const addSub = () => {
    if (!newSub.value.trim()) return;
    subs.push({ title: newSub.value.trim(), done: false });
    newSub.value = '';
    renderSubs();
    newSub.focus();
  };
  newSub.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addSub();
    }
  });
  const renderSubs = () =>
    subList.replaceChildren(
      ...subs.map((s, i) =>
        h(
          'li',
          {},
          h('input', { type: 'checkbox', checked: s.done, 'aria-label': `Hecho: ${s.title}`, onchange: (e) => (s.done = e.target.checked) }),
          h('input', { type: 'text', value: s.title, maxlength: 200, 'aria-label': 'Paso', oninput: (e) => (s.title = e.target.value) }),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Quitar ${s.title}`, onclick: () => (subs.splice(i, 1), renderSubs()) }, icon('close'))
        )
      )
    );
  renderSubs();

  const dateBlock = h('div', { class: 'stack' }, h('div', { class: 'grid-2' }, field('Fecha', date), field('Hora (opcional)', time)), dayBox, h('div', { class: 'grid-2' }, field('Duración', duration), field('Aviso', remind)));
  const repeatBlock = h('div', { class: 'stack' }, field('Repetir', freq), ruleExtra);
  const syncRow = h('label', { class: 'check' }, sync, h('span', {}, 'Mostrar en mi calendario de Google / Apple'));

  const update = () => {
    dateBlock.hidden = !hasDate.checked;
    repeatBlock.hidden = !hasDate.checked;
    syncRow.hidden = !hasDate.checked;
    duration.disabled = !time.value;
    drawDay();
    ruleExtra.hidden = !freq.value;
    weekdayBox.hidden = freq.value !== 'weekly';
    const unit = { daily: 'día(s)', weekly: 'semana(s)', monthly: 'mes(es)', yearly: 'año(s)' }[freq.value] ?? '';
    ruleExtra.querySelector('#unit').textContent = unit;
  };
  [hasDate, time, freq].forEach((el) => el.addEventListener('change', update));

  const collect = () => {
    const out = {
      title: title.value.trim(),
      notes: notes.value,
      category_id: catId,
      priority: prio,
      due_date: hasDate.checked ? date.value || null : null,
      due_time: hasDate.checked && time.value ? time.value : null,
      duration_min: Number(duration.value),
      remind_min: hasDate.checked && remind.value !== '' ? Number(remind.value) : null,
      sync_calendar: sync.checked,
      recurrence:
        hasDate.checked && freq.value
          ? { freq: freq.value, interval: Number(interval.value) || 1, byweekday: freq.value === 'weekly' ? [...weekdays] : undefined, until: until.value || undefined }
          : null,
      subtasks: subs.filter((s) => s.title.trim()),
    };
    if (isNew) out.status = t.status;
    return out;
  };

  const form = h(
    'form',
    {
      class: 'stack',
      onsubmit: async (e) => {
        e.preventDefault();
        const body = collect();
        if (!body.title) return title.focus();
        const r = await attempt(() => (isNew ? api('tasks', { method: 'POST', body }) : api(`tasks/${t.id}`, { method: 'PUT', body })));
        if (r) {
          emit('tasks');
          close();
          toast(isNew ? 'Tarea creada' : 'Tarea guardada');
        }
      },
    },
    field('Qué', title),
    category,
    h('label', { class: 'check' }, hasDate, h('span', {}, 'Tiene fecha')),
    dateBlock,
    repeatBlock,
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Prioridad'), priority),
    notes,
    syncRow,
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Subtareas'), subList, h('div', { class: 'row' }, newSub, h('button', { type: 'button', class: 'btn', onclick: addSub }, 'Añadir'))),
    h(
      'div',
      { class: 'row between sheet-actions' },
      isNew
        ? h('span')
        : h(
            'div',
            { class: 'row' },
            h(
              'button',
              {
                type: 'button',
                class: 'btn danger ghost',
                onclick: async () => {
                  const msg = t.recurrence ? `¿Borrar la serie completa "${t.title}"? (${describeRule(t.recurrence)})` : `¿Borrar "${t.title}"?`;
                  if (!(await confirmDialog(msg))) return;
                  if (await attempt(() => api(`tasks/${t.id}`, { method: 'DELETE' }))) {
                    emit('tasks');
                    close();
                    toast('Tarea borrada');
                  }
                },
              },
              t.recurrence ? 'Borrar serie' : 'Borrar'
            ),
            t.recurrence &&
              occurrenceDate &&
              h(
                'button',
                {
                  type: 'button',
                  class: 'btn ghost',
                  onclick: async () => {
                    if (await attempt(() => api(`tasks/${t.id}/skip`, { method: 'POST', body: { date: occurrenceDate } }))) {
                      emit('tasks');
                      close();
                      toast('Repetición quitada', {
                        action: 'Deshacer',
                        onAction: () => api(`tasks/${t.id}/skip`, { method: 'POST', body: { date: occurrenceDate, skip: false } }).then(() => emit('tasks')),
                      });
                    }
                  },
                },
                'Quitar solo este día'
              )
          ),
      h('button', { type: 'submit', class: 'btn primary' }, isNew ? 'Crear tarea' : 'Guardar')
    )
  );
  renderCategory();
  update();
  const { close } = sheet(isNew ? 'Nueva tarea' : 'Editar tarea', form);
  loadDay(); // con la hoja ya abierta: date-es no da su valor antes
  if (isNew) setTimeout(() => title.focus(), 50);
}
