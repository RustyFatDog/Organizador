// El día por horas: qué filas se pintan. Sin DOM, para poder probarlo.

const pad = (n) => String(n).padStart(2, '0');

/** "2027-01-11T10:30" → minutos dentro del día `day` (0 si empezó antes, 1440 si acaba después). */
export function minutesIn(day, iso) {
  const d = iso.slice(0, 10);
  if (d < day) return 0;
  if (d > day) return 1440;
  return Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
}

/**
 * items: [{ from, to }] en minutos. Devuelve una fila por cosa y una por cada hora en la que no empieza nada:
 * { time, item } | { time, during } (`during`: lo que sigue en marcha a esa hora, o undefined).
 */
export function hourRows(items, { first = 8, last = 21 } = {}) {
  const sorted = [...items].sort((a, b) => a.from - b.from);
  const lo = Math.min(first, ...sorted.map((i) => Math.floor(i.from / 60)));
  const hi = Math.min(23, Math.max(last, ...sorted.map((i) => Math.floor((Math.max(i.to, i.from + 1) - 1) / 60))));
  const rows = [];
  for (let hour = lo; hour <= hi; hour++) {
    const starting = sorted.filter((i) => Math.floor(i.from / 60) === hour);
    if (starting.length) for (const item of starting) rows.push({ time: `${hour}:${pad(item.from % 60)}`, item });
    else rows.push({ time: `${hour}:00`, during: sorted.findLast((i) => i.from < hour * 60 && i.to > hour * 60) });
  }
  return rows;
}
