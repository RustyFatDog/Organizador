// La cinta de un día: un tramo por cada cosa con hora.
import { h } from './ui.js';
import { catColor } from './state.js';
import { localIso } from './days.js';
import { minutesIn } from './hours.js';

/** Tareas y eventos con hora de un día (de loadDays) → [{ occ | ev, title, color, from, to }]. */
export const timedItems = (day, data) => [
  ...data.tasks.filter((o) => !o.allDay).map((o) => ({ occ: o, title: o.task.title, color: catColor(o.task.category_id), from: minutesIn(day, o.start), to: minutesIn(day, o.end) })),
  ...data.events.filter((e) => !e.all_day).map((e) => ({ ev: e, title: e.title, color: e.color, from: minutesIn(day, localIso(e.start)), to: minutesIn(day, localIso(e.end)) })),
];

const pct = (min, { lo, hi }) => `${((min - lo) / (hi - lo)) * 100}%`;

export const track = (items, range) =>
  h(
    'span',
    { class: 'track', 'aria-hidden': 'true' },
    items.map((i) => h('i', { class: i.mine ? 'is-mine' : undefined, style: { left: pct(i.from, range), width: `calc(${pct(i.to - i.from + range.lo, range)} - 2px)`, '--cat': i.color } }))
  );

export function trackAxis(range) {
  const hours = [];
  for (let m = Math.ceil(range.lo / 240) * 240; m < range.hi; m += 240) hours.push(h('span', { style: { left: pct(m, range) } }, m / 60));
  return h('div', { class: 'track-axis', 'aria-hidden': 'true' }, hours);
}
