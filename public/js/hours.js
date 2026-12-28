// El día en una cinta: qué filas y qué tramos se pintan. Sin DOM, para poder probarlo.

/** "2027-01-11T10:30" → minutos dentro del día `day` (0 si empezó antes, 1440 si acaba después). */
export function minutesIn(day, iso) {
  const d = iso.slice(0, 10);
  if (d < day) return 0;
  if (d > day) return 1440;
  return Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
}

export const clock = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;

/** 90 → "1 h 30 min" */
export const lasts = (min) => [min >= 60 && `${Math.floor(min / 60)} h`, (min % 60 || !min) && `${min % 60} min`].filter(Boolean).join(' ');

/**
 * items: [{ from, to }] en minutos; now: minutos si el día es hoy, o null.
 * Devuelve las cosas en orden, con los huecos de media hora o más plegados en una fila:
 * { item } | { free: { from, to } } | { now, next } (`next`: lo siguiente que empieza, o undefined).
 */
export function dayRows(items, now = null) {
  const sorted = [...items].sort((a, b) => a.from - b.from);
  const rows = [];
  let end = null; // hasta cuándo está ocupado lo ya puesto
  let nowDone = now === null;
  for (const item of sorted) {
    if (!nowDone && item.from > now) {
      rows.push({ now, next: item }); // ocupa el sitio del hueco
      nowDone = true;
    } else if (end !== null && item.from - end >= 30) rows.push({ free: { from: end, to: item.from } });
    rows.push({ item });
    end = Math.max(end ?? 0, item.to);
  }
  if (!nowDone && sorted.length) rows.push({ now, next: undefined });
  return rows;
}

/** Horas que abarca una cinta: de 7 a 22, o más si hay algo fuera. */
export function trackRange(items) {
  return {
    lo: Math.min(420, ...items.map((i) => Math.floor(i.from / 60) * 60)),
    hi: Math.max(1320, ...items.map((i) => Math.ceil(i.to / 60) * 60)),
  };
}
