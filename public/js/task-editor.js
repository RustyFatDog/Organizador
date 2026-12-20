// Hoja para crear o editar una tarea.
import { h, api, sheet, field, attempt, confirmDialog, toast, todayStr, WEEKDAYS, PRIORITIES, describeRule } from './ui.js';
import { state, emit } from './state.js';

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

  const title = h('input', { type: 'text', value: t.title, placeholder: 'Ej.: Ir a correr', required: true, maxlength: 200, autocomplete: 'off' });
  const notes = h('textarea', { rows: 2, placeholder: 'Notas (opcional)' }, t.notes);

  const category = h(
    'select',
    {},
    h('option', { value: '' }, 'Sin categoría'),
    state.categories.map((c) => h('option', { value: c.id, selected: c.id === t.category_id }, c.name))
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
  const date = h('input', { type: 'date', value: t.due_date || todayStr() });
  const time = h('input', { type: 'time', value: t.due_time || '' });
  const duration = h(
    'select',
    {},
    [15, 30, 45, 60, 90, 120, 180, 240].map((m) => h('option', { value: m, selected: m === t.duration_min }, m < 60 ? `${m} min` : `${m / 60} h`.replace('.5', ',5')))
  );
  if (![15, 30, 45, 60, 90, 120, 180, 240].includes(t.duration_min)) duration.append(h('option', { value: t.duration_min, selected: true }, `${t.duration_min} min`));
  const remind = h('select', {}, REMINDERS.map(([v, l]) => h('option', { value: v, selected: String(t.remind_min ?? '') === v }, l)));
  const sync = h('input', { type: 'checkbox', checked: t.sync_calendar !== false });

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
  const until = h('input', { type: 'date', value: rule?.until ?? '' });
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
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Quitar ${s.title}`, onclick: () => (subs.splice(i, 1), renderSubs()) }, '✕')
        )
      )
    );
  renderSubs();

  const dateBlock = h('div', { class: 'stack' }, h('div', { class: 'grid-2' }, field('Fecha', date), field('Hora (opcional)', time)), h('div', { class: 'grid-2' }, field('Duración', duration), field('Aviso', remind)));
  const repeatBlock = h('div', { class: 'stack' }, field('Repetir', freq), ruleExtra);
  const syncRow = h('label', { class: 'check' }, sync, h('span', {}, 'Mostrar en mi calendario de Google / Apple'));

  const update = () => {
    dateBlock.hidden = !hasDate.checked;
    repeatBlock.hidden = !hasDate.checked;
    syncRow.hidden = !hasDate.checked;
    duration.disabled = !time.value;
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
      category_id: category.value ? Number(category.value) : null,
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
    field('Título', title),
    notes,
    h('div', { class: 'grid-2' }, field('Categoría', category), h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Prioridad'), priority)),
    h('label', { class: 'check' }, hasDate, h('span', {}, 'Tiene fecha')),
    dateBlock,
    repeatBlock,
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
  update();
  const { close } = sheet(isNew ? 'Nueva tarea' : 'Editar tarea', form);
  if (isNew) setTimeout(() => title.focus(), 50);
}
