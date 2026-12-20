/**
 * Utilidades de fechas. Las fechas "de calendario" se manejan como texto YYYY-MM-DD
 * en la zona horaria del servidor (variable TZ, p. ej. Europe/Madrid).
 */

export const pad = (n) => String(n).padStart(2, '0');

export function ymd(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s, n) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

export function today() {
  return ymd(new Date());
}

export function isYmd(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseYmd(s).getTime());
}

export function isHm(s) {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

export function daysInMonth(y, m /* 1-12 */) {
  return new Date(y, m, 0).getDate();
}

/** Fecha local (YYYY-MM-DD + HH:MM) → objeto Date. */
export function localDateTime(dateStr, timeStr = '00:00') {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
}

export function monthOf(s) {
  return s.slice(0, 7);
}

export function addMonths(month /* YYYY-MM */, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}


function dayIndex(s) {
  // Días desde la época, sin problemas de horario de verano.
  const [y, m, d] = s.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

/**
 * Repeticiones de una serie entre from y to (incluidos).
 * rule = { freq: 'daily'|'weekly'|'monthly'|'yearly', interval, byweekday: [0..6] (0 = lunes), until, count }
 */
export function expandRecurrence(startDate, rule, from, to) {
  const out = [];
  if (!rule || !rule.freq) {
    if (startDate >= from && startDate <= to) out.push(startDate);
    return out;
  }
  const interval = Math.max(1, Number(rule.interval) || 1);
  const until = rule.until && rule.until < to ? rule.until : to;
  const maxCount = rule.count ? Number(rule.count) : Infinity;
  let produced = 0;
  const startIdx = dayIndex(startDate);

  const push = (s) => {
    if (s < startDate || s > until) return false;
    produced++;
    if (produced > maxCount) return 'stop';
    if (s >= from) out.push(s);
    return true;
  };

  if (rule.freq === 'daily') {
    // Saltamos directamente cerca de "from" si no hay count.
    let s = startDate;
    if (maxCount === Infinity && from > startDate) {
      const steps = Math.floor((dayIndex(from) - startIdx) / interval);
      s = addDays(startDate, steps * interval);
    }
    for (; s <= until; s = addDays(s, interval)) if (push(s) === 'stop') break;
  } else if (rule.freq === 'weekly') {
    const start = parseYmd(startDate);
    const startWd = (start.getDay() + 6) % 7;
    const days = (rule.byweekday?.length ? [...rule.byweekday] : [startWd]).map(Number).sort();
    const weekStart = addDays(startDate, -startWd);
    let w = 0;
    if (maxCount === Infinity && from > startDate) {
      w = Math.max(0, Math.floor((dayIndex(from) - dayIndex(weekStart)) / 7 / interval) - 1);
    }
    outer: for (; ; w++) {
      const ws = addDays(weekStart, w * 7 * interval);
      if (ws > until) break;
      for (const wd of days) {
        const s = addDays(ws, wd);
        if (s > until) break outer;
        if (push(s) === 'stop') break outer;
      }
    }
  } else if (rule.freq === 'monthly') {
    const [y, m, d] = startDate.split('-').map(Number);
    for (let i = 0; ; i += interval) {
      const dt = new Date(y, m - 1 + i, 1);
      const day = Math.min(d, daysInMonth(dt.getFullYear(), dt.getMonth() + 1));
      const s = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(day)}`;
      if (s > until) break;
      if (push(s) === 'stop') break;
    }
  } else if (rule.freq === 'yearly') {
    const [y, m, d] = startDate.split('-').map(Number);
    for (let i = 0; ; i += interval) {
      const day = Math.min(d, daysInMonth(y + i, m));
      const s = `${y + i}-${pad(m)}-${pad(day)}`;
      if (s > until) break;
      if (push(s) === 'stop') break;
    }
  }
  return out;
}


// ---------- zonas horarias (para iCalendar con TZID) ----------

/** Desfase (ms) de la zona tz en el instante date. */
function tzOffset(date, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Hora "de pared" en la zona tz → Date (instante real). */
export function zonedToDate(y, mo, d, h, mi, s, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  try {
    let off = tzOffset(new Date(guess), tz);
    let t = guess - off;
    const off2 = tzOffset(new Date(t), tz);
    if (off2 !== off) t = guess - off2;
    return new Date(t);
  } catch {
    // Zona desconocida: usamos la del servidor.
    return new Date(y, mo - 1, d, h, mi, s);
  }
}
