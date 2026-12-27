// Vista Calendario (FullCalendar): tareas, eventos de Google/iCloud y gastos fijos juntos.
import { h, icon, mount, api, attempt, sheet, field, toast, confirmDialog, eur, addDays, ymd } from '../ui.js';
import { catColor, emit } from '../state.js';
import { openTaskEditor } from '../task-editor.js';
import { renderWeek } from './week.js';

let calendar = null;
let calInfo = null;

const p2 = (n) => String(n).padStart(2, '0');
const localIso = (d) => `${ymd(d)}T${p2(d.getHours())}:${p2(d.getMinutes())}`;

async function loadCalInfo() {
  calInfo = await api('/api/calendars').catch(() => ({ calendars: [], accounts: [] }));
  return calInfo;
}

const writable = () => (calInfo?.calendars ?? []).filter((c) => !c.read_only && c.visible);

async function fetchAll(info, success, failure) {
  try {
    const from = ymd(info.start);
    const to = addDays(ymd(info.end), -1);
    const [agenda, cal] = await Promise.all([api(`agenda?from=${from}&to=${to}`), api(`/api/calendars/events?from=${from}&to=${to}`).catch(() => ({ events: [] }))]);
    const events = [];
    for (const o of agenda.occurrences) {
      const color = catColor(o.task.category_id);
      events.push({
        id: `t-${o.task.id}-${o.date}`,
        title: (o.done ? '✓ ' : '') + o.task.title,
        start: o.start,
        end: o.end,
        allDay: o.allDay,
        backgroundColor: color,
        borderColor: color,
        classNames: ['ev-task', o.done ? 'is-done' : '', `prio-${o.task.priority}`],
        editable: !o.task.recurrence,
        extendedProps: { kind: 'task', occ: o },
      });
    }
    for (const e of cal.events) {
      events.push({
        id: `e-${e.id}`,
        title: e.title,
        start: e.all_day ? e.start : e.start,
        end: e.end,
        allDay: Boolean(e.all_day),
        backgroundColor: 'transparent',
        borderColor: e.color,
        textColor: 'inherit',
        classNames: ['ev-external'],
        editable: !e.read_only && !e.recurring,
        extendedProps: { kind: 'external', ev: e },
      });
    }
    for (const f of agenda.fixed) {
      events.push({
        id: `f-${f.id}-${f.date}`,
        title: `${f.name} · ${eur(f.amount)}`,
        start: f.date,
        allDay: true,
        classNames: ['ev-fixed'],
        editable: false,
        extendedProps: { kind: 'fixed', fixed: f },
      });
    }
    success(events);
  } catch (e) {
    failure(e);
  }
}

function openExternalEditor(ev, initial) {
  const isNew = !ev;
  const cals = writable();
  if (isNew && !cals.length) return toast('Conecta un calendario de Google o iCloud en Más → Ajustes', { error: true });
  const readOnly = ev && (ev.read_only || ev.recurring);
  const allDay = h('input', { type: 'checkbox', checked: ev ? Boolean(ev.all_day) : initial.allDay });
  const s0 = ev ? (ev.all_day ? ev.start : localIso(new Date(ev.start))) : initial.start;
  const e0 = ev ? (ev.all_day ? addDays(ev.end, -1) : localIso(new Date(ev.end))) : initial.end;
  const title = h('input', { type: 'text', value: ev?.title ?? '', placeholder: 'Título del evento', disabled: readOnly });
  const calSel = h('select', { disabled: !isNew }, (isNew ? cals : calInfo.calendars.filter((c) => c.id === ev.calendar_id)).map((c) => h('option', { value: c.id }, c.name)));
  const startDate = h('date-es', { value: s0.slice(0, 10), disabled: readOnly });
  const startTime = h('input', { type: 'time', value: s0.slice(11, 16) || '10:00', disabled: readOnly });
  const endDate = h('date-es', { value: e0.slice(0, 10), disabled: readOnly });
  const endTime = h('input', { type: 'time', value: e0.slice(11, 16) || '11:00', disabled: readOnly });
  const location = h('input', { type: 'text', value: ev?.location ?? '', placeholder: 'Lugar (opcional)', disabled: readOnly });
  const description = h('textarea', { rows: 3, placeholder: 'Descripción (opcional)', disabled: readOnly }, ev?.description ?? '');
  const sync = () => {
    startTime.hidden = endTime.hidden = allDay.checked;
  };
  allDay.addEventListener('change', sync);
  sync();

  const form = h(
    'form',
    {
      class: 'stack',
      onsubmit: async (e) => {
        e.preventDefault();
        const body = {
          title: title.value,
          location: location.value,
          description: description.value,
          allDay: allDay.checked,
          start: allDay.checked ? startDate.value : `${startDate.value}T${startTime.value}`,
          end: allDay.checked ? addDays(endDate.value, 1) : `${endDate.value}T${endTime.value}`,
        };
        if (isNew) body.calendar_id = Number(calSel.value);
        const r = await attempt(() => (isNew ? api('/api/calendars/events', { method: 'POST', body }) : api(`/api/calendars/events/${ev.id}`, { method: 'PATCH', body })));
        if (r) {
          close();
          toast(isNew ? 'Evento creado' : 'Evento guardado');
          calendar?.refetchEvents();
        }
      },
    },
    readOnly && h('p', { class: 'notice' }, ev.recurring ? 'Este evento se repite: cámbialo desde Google Calendar o el Calendario de Apple.' : 'Este calendario es de solo lectura.'),
    field('Calendario', calSel),
    field('Título', title),
    h('label', { class: 'check' }, allDay, h('span', {}, 'Todo el día')),
    h('div', { class: 'grid-2' }, field('Empieza', h('div', { class: 'row' }, startDate, startTime)), field('Termina', h('div', { class: 'row' }, endDate, endTime))),
    location,
    description,
    !readOnly &&
      h(
        'div',
        { class: 'row between sheet-actions' },
        isNew
          ? h('span')
          : h(
              'button',
              {
                type: 'button',
                class: 'btn danger ghost',
                onclick: async () => {
                  if (!(await confirmDialog(`¿Borrar "${ev.title}" de ${ev.calendar_name}?`))) return;
                  if (await attempt(() => api(`/api/calendars/events/${ev.id}`, { method: 'DELETE' }))) {
                    close();
                    toast('Evento borrado');
                    calendar?.refetchEvents();
                  }
                },
              },
              'Borrar'
            ),
        h('button', { type: 'submit', class: 'btn primary' }, isNew ? 'Crear evento' : 'Guardar')
      )
  );
  const { close } = sheet(isNew ? 'Nuevo evento' : ev.calendar_name, form);
}

function chooseNew(info) {
  const allDay = info.allDay;
  const start = allDay ? ymd(info.start) : localIso(info.start);
  const endD = info.end ?? new Date(info.start.getTime() + 3600000);
  const end = allDay ? addDays(ymd(endD), info.end ? -1 : 0) : localIso(endD);
  if (!writable().length) {
    return openTaskEditor({ due_date: ymd(info.start), due_time: allDay ? '' : start.slice(11, 16) });
  }
  const { close } = sheet(
    'Añadir',
    h(
      'div',
      { class: 'stack' },
      h('button', { type: 'button', class: 'btn primary block', onclick: () => (close(), openTaskEditor({ due_date: ymd(info.start), due_time: allDay ? '' : start.slice(11, 16), duration_min: allDay ? 60 : Math.max(15, Math.round((endD - info.start) / 60000)) })) }, '✓ Nueva tarea'),
      h('button', { type: 'button', class: 'btn block', onclick: () => (close(), openExternalEditor(null, { allDay, start, end })) }, icon('calendar'), 'Nuevo evento en Google / iCloud')
    )
  );
}

async function onMove(info) {
  const { kind, occ, ev } = info.event.extendedProps;
  const s = info.event.start;
  const e = info.event.end;
  const allDay = info.event.allDay;
  let ok;
  if (kind === 'task') {
    ok = await attempt(() =>
      api(`tasks/${occ.task.id}`, {
        method: 'PUT',
        body: {
          due_date: ymd(s),
          due_time: allDay ? null : `${p2(s.getHours())}:${p2(s.getMinutes())}`,
          ...(e && !allDay ? { duration_min: Math.round((e - s) / 60000) } : {}),
        },
      })
    );
    if (ok) emit('tasks');
  } else if (kind === 'external') {
    const end = e ?? new Date(s.getTime() + (allDay ? 86400000 : 3600000));
    ok = await attempt(() =>
      api(`/api/calendars/events/${ev.id}`, {
        method: 'PATCH',
        body: { allDay, start: allDay ? ymd(s) : localIso(s), end: allDay ? ymd(end) : localIso(end) },
      })
    );
  }
  if (!ok) info.revert();
  else calendar?.refetchEvents();
}

export async function renderCalendar(root, sub) {
  calendar?.destroy();
  calendar = null;
  await loadCalInfo();
  const tab = (id, name) => h('a', { class: `subtab${id === (sub ?? '') ? ' is-active' : ''}`, href: `#calendario${id && `/${id}`}`, 'aria-current': id === (sub ?? '') ? 'page' : undefined }, name);
  const tabs = h('nav', { class: 'subtabs', 'aria-label': 'Calendario' }, tab('', 'Semana'), tab('mes', 'Mes y día'));
  const notice = !calInfo.accounts?.length && h('p', { class: 'notice' }, 'Aún no has conectado Google Calendar ni iCloud. ', h('a', { href: '#ajustes' }, 'Conectar calendarios'));
  if (sub !== 'mes') return renderWeek(root, { tabs, notice, openEvent: openExternalEditor });
  if (!window.FullCalendar) {
    mount(root, h('p', { class: 'empty' }, 'No se pudo cargar el calendario.'));
    return;
  }
  const narrow = window.matchMedia('(max-width: 700px)').matches;
  const el = h('div', { class: 'calendar-wrap' });
  mount(root, tabs, notice, el);
  const savedView = localStorage.getItem('calView');
  calendar = new window.FullCalendar.Calendar(el, {
    locale: 'es',
    firstDay: 1,
    height: 'auto',
    initialView: savedView && savedView !== 'listWeek' ? savedView : 'dayGridMonth',
    headerToolbar: narrow ? { left: 'prev,next today', center: '', right: 'dayGridMonth,timeGridDay' } : { left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,timeGridDay' },
    footerToolbar: narrow ? { center: 'title' } : false,
    buttonText: { today: 'Hoy', month: 'Mes', week: 'Semana', day: 'Día' },
    nowIndicator: true,
    selectable: true,
    selectMirror: true,
    editable: true,
    eventLongPressDelay: 350,
    selectLongPressDelay: 350,
    dayMaxEvents: 4,
    slotMinTime: '06:00:00',
    scrollTime: '07:30:00',
    eventTimeFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
    slotLabelFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
    events: fetchAll,
    select: (info) => {
      calendar.unselect();
      chooseNew(info);
    },
    eventClick: (info) => {
      const { kind, occ, ev } = info.event.extendedProps;
      if (kind === 'task') openTaskEditor(occ.task, { occurrenceDate: occ.date });
      else if (kind === 'external') openExternalEditor(ev);
      else location.hash = '#ahorro/fijos';
    },
    eventDrop: onMove,
    eventResize: onMove,
    datesSet: (info) => localStorage.setItem('calView', info.view.type),
  });
  calendar.render();
}

export function refreshCalendar() {
  calendar?.refetchEvents();
}
