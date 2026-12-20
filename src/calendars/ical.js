/** Lectura y escritura mínima de iCalendar (RFC 5545) para CalDAV/iCloud. */
import crypto from 'node:crypto';
import { addDays, expandRecurrence, zonedToDate } from '../dates.js';

export const SERVER_TZ = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Madrid';

// ---------- lectura ----------

function unfold(text) {
  return text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

function parseLine(line) {
  // NOMBRE;PARAM=valor;PARAM2="x":valor
  let i = 0;
  let inQuote = false;
  for (; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ':' && !inQuote) break;
  }
  const head = line.slice(0, i);
  const value = line.slice(i + 1);
  const [name, ...paramParts] = head.split(';');
  const params = {};
  for (const p of paramParts) {
    const j = p.indexOf('=');
    if (j > 0) params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params, value };
}

export function unescapeText(v = '') {
  return v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}

/** Valor de fecha iCalendar → { allDay, date?, utc?, wall, tz } */
export function parseDateValue(value, params = {}) {
  const v = value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  const date = `${y}-${mo}-${d}`;
  if (params.VALUE === 'DATE' || h === undefined) return { allDay: true, date, wall: { y: +y, mo: +mo, d: +d, h: 0, mi: 0, s: 0 }, tz: null };
  const wall = { y: +y, mo: +mo, d: +d, h: +h, mi: +mi, s: +(s || 0) };
  let utc;
  let tz = null;
  if (z) {
    utc = new Date(Date.UTC(wall.y, wall.mo - 1, wall.d, wall.h, wall.mi, wall.s));
    tz = 'UTC';
  } else if (params.TZID) {
    tz = params.TZID.replace(/^\/[^/]+\/[^/]+\//, ''); // "/mozilla.org/.../Europe/Madrid" → Europe/Madrid
    utc = zonedToDate(wall.y, wall.mo, wall.d, wall.h, wall.mi, wall.s, tz);
  } else {
    tz = SERVER_TZ;
    utc = zonedToDate(wall.y, wall.mo, wall.d, wall.h, wall.mi, wall.s, tz);
  }
  return { allDay: false, date, utc, wall, tz };
}

function parseDuration(v = '') {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return 0;
  const [, sign, w, d, h, mi, s] = m;
  const ms = ((+w || 0) * 7 * 86400 + (+d || 0) * 86400 + (+h || 0) * 3600 + (+mi || 0) * 60 + (+s || 0)) * 1000;
  return sign === '-' ? -ms : ms;
}

export function parseRRule(v) {
  const r = Object.fromEntries(
    v.split(';').map((p) => {
      const [k, val] = p.split('=');
      return [k.toUpperCase(), val];
    })
  );
  return r;
}

/** Extrae los VEVENT de un texto iCalendar. */
export function parseEvents(text) {
  const events = [];
  let cur = null;
  let depth = 0; // ignora VALARM dentro de VEVENT
  for (const line of unfold(text)) {
    if (!line) continue;
    const p = parseLine(line);
    if (p.name === 'BEGIN') {
      if (p.value === 'VEVENT' && !cur) {
        cur = { props: [], exdates: [] };
        depth = 0;
      } else if (cur) depth++;
      continue;
    }
    if (p.name === 'END') {
      if (cur && depth > 0) depth--;
      else if (cur && p.value === 'VEVENT') {
        events.push(finishEvent(cur));
        cur = null;
      }
      continue;
    }
    if (!cur || depth > 0) continue;
    cur.props.push(p);
    if (p.name === 'EXDATE') {
      for (const v of p.value.split(',')) {
        const d = parseDateValue(v, p.params);
        if (d) cur.exdates.push(d);
      }
    }
  }
  return events;
}

function finishEvent(cur) {
  const get = (n) => cur.props.find((p) => p.name === n);
  const dtstart = get('DTSTART') && parseDateValue(get('DTSTART').value, get('DTSTART').params);
  let dtend = get('DTEND') && parseDateValue(get('DTEND').value, get('DTEND').params);
  const duration = get('DURATION') ? parseDuration(get('DURATION').value) : null;
  const rid = get('RECURRENCE-ID');
  return {
    uid: get('UID')?.value ?? '',
    summary: unescapeText(get('SUMMARY')?.value ?? ''),
    description: unescapeText(get('DESCRIPTION')?.value ?? ''),
    location: unescapeText(get('LOCATION')?.value ?? ''),
    status: get('STATUS')?.value ?? '',
    dtstart,
    dtend,
    duration,
    rrule: get('RRULE') ? parseRRule(get('RRULE').value) : null,
    exdates: cur.exdates,
    recurrenceId: rid ? parseDateValue(rid.value, rid.params) : null,
    taskId: get('X-NICOLE-TASK-ID')?.value ?? null,
  };
}

/** Inicio/fin de un evento como lo guardamos: ISO UTC, o YYYY-MM-DD (fin exclusivo) si es de todo el día. */
function span(ev, startOverride) {
  const st = startOverride || ev.dtstart;
  if (st.allDay) {
    let lenDays = 1;
    if (ev.dtend?.allDay) lenDays = Math.max(1, Math.round((Date.UTC(ev.dtend.wall.y, ev.dtend.wall.mo - 1, ev.dtend.wall.d) - Date.UTC(ev.dtstart.wall.y, ev.dtstart.wall.mo - 1, ev.dtstart.wall.d)) / 86400000));
    else if (ev.duration) lenDays = Math.max(1, Math.round(ev.duration / 86400000));
    return { all_day: 1, start: st.date, end: addDays(st.date, lenDays) };
  }
  let len = 3600000;
  if (ev.dtend && !ev.dtend.allDay) len = ev.dtend.utc - ev.dtstart.utc;
  else if (ev.duration !== null) len = ev.duration;
  return { all_day: 0, start: st.utc.toISOString(), end: new Date(st.utc.getTime() + Math.max(0, len)).toISOString() };
}

const dayKey = (dv) => (dv.allDay ? dv.date : dv.utc.toISOString());

/**
 * Convierte los VEVENT de un recurso en apariciones dentro de [from, to] (YYYY-MM-DD).
 * Si el servidor ya expandió las repeticiones, las devuelve tal cual; si no, las expande aquí
 * (FREQ, INTERVAL, BYDAY simples, UNTIL, COUNT, EXDATE y repeticiones modificadas).
 */
export function eventInstances(vevents, from, to) {
  const out = [];
  const master = vevents.find((e) => !e.recurrenceId && e.dtstart);
  const overrides = vevents.filter((e) => e.recurrenceId && e.dtstart);

  const base = (ev, s, recurring) => ({
    uid: ev.uid,
    title: ev.summary,
    description: ev.description,
    location: ev.location,
    taskId: ev.taskId || master?.taskId || null,
    recurring,
    ...s,
  });

  if (master && master.rrule && master.status !== 'CANCELLED') {
    const rule = toRule(master.rrule, master.dtstart);
    const overridden = new Set(overrides.map((o) => dayKey(o.recurrenceId)));
    const excluded = new Set(master.exdates.map(dayKey));
    const fromWide = addDays(from, -7);
    for (const date of expandRecurrence(master.dtstart.date, rule, fromWide, to)) {
      const [y, mo, d] = date.split('-').map(Number);
      const st = master.dtstart.allDay
        ? { allDay: true, date, wall: { y, mo, d, h: 0, mi: 0, s: 0 } }
        : { allDay: false, date, utc: zonedToDate(y, mo, d, master.dtstart.wall.h, master.dtstart.wall.mi, master.dtstart.wall.s, master.dtstart.tz || SERVER_TZ) };
      if (excluded.has(dayKey(st)) || overridden.has(dayKey(st))) continue;
      const s = span(master, st);
      if (s.end.slice(0, 10) < from || s.start.slice(0, 10) > to) continue;
      out.push({ ...base(master, s, true), remoteId: `${master.uid}|${dayKey(st)}` });
    }
  } else if (master && master.status !== 'CANCELLED') {
    out.push({ ...base(master, span(master), false), remoteId: master.uid });
  }

  for (const o of overrides) {
    if (o.status === 'CANCELLED') continue;
    const s = span(o);
    out.push({ ...base(o, s, true), remoteId: `${o.uid}|${dayKey(o.recurrenceId)}` });
  }
  return out;
}

const BYDAY = { MO: 0, TU: 1, WE: 2, TH: 3, FR: 4, SA: 5, SU: 6 };

function toRule(r, dtstart) {
  const freq = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' }[r.FREQ];
  if (!freq) return null;
  const rule = { freq, interval: Number(r.INTERVAL) || 1 };
  if (r.BYDAY && freq === 'weekly') rule.byweekday = r.BYDAY.split(',').map((d) => BYDAY[d.slice(-2)]).filter((d) => d !== undefined);
  if (r.COUNT) rule.count = Number(r.COUNT);
  if (r.UNTIL) {
    const u = parseDateValue(r.UNTIL, {});
    if (u) rule.until = u.allDay ? u.date : localYmdIn(u.utc, dtstart.tz);
  }
  return rule;
}

function localYmdIn(date, tz) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || SERVER_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

// ---------- escritura ----------

export function escapeText(v = '') {
  return String(v).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function fold(line) {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts = [];
  let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (parts.length ? 74 : 75)) {
      parts.push(cur);
      cur = '';
    }
    cur += ch;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

const compact = (s) => s.replace(/[-:]/g, '');
const utcStamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * Evento de la app → iCalendar.
 * ev = { uid, title, description, location, allDay, start: 'YYYY-MM-DD' | 'YYYY-MM-DDTHH:MM', end, rrule, exdates: [YYYY-MM-DD], taskId }
 */
export function buildICS(ev) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nicole Organizada//ES', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT'];
  lines.push(`UID:${ev.uid}`, `DTSTAMP:${utcStamp()}`);
  if (ev.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${compact(ev.start)}`, `DTEND;VALUE=DATE:${compact(ev.end)}`);
  } else {
    lines.push(`DTSTART;TZID=${SERVER_TZ}:${compact(ev.start)}00`, `DTEND;TZID=${SERVER_TZ}:${compact(ev.end)}00`);
  }
  lines.push(`SUMMARY:${escapeText(ev.title)}`);
  if (ev.description) lines.push(`DESCRIPTION:${escapeText(ev.description)}`);
  if (ev.location) lines.push(`LOCATION:${escapeText(ev.location)}`);
  if (ev.rrule) lines.push(`RRULE:${ev.rrule}`);
  if (ev.exdates?.length) {
    if (ev.allDay) lines.push(`EXDATE;VALUE=DATE:${ev.exdates.map(compact).join(',')}`);
    else lines.push(`EXDATE;TZID=${SERVER_TZ}:${ev.exdates.map((d) => `${compact(d)}T${compact(ev.start.slice(11))}00`).join(',')}`);
  }
  if (ev.taskId) lines.push(`X-NICOLE-TASK-ID:${ev.taskId}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** Cambia título, horario, lugar o descripción de un VEVENT existente conservando lo demás. */
export function patchICS(text, changes) {
  const lines = unfold(text);
  const out = [];
  let inEvent = false;
  let depth = 0;
  let done = false;
  for (const line of lines) {
    if (!line) continue;
    const p = parseLine(line);
    if (p.name === 'BEGIN' && p.value === 'VEVENT' && !inEvent && !done) {
      inEvent = true;
      out.push(line);
      continue;
    }
    if (inEvent && p.name === 'BEGIN') depth++;
    if (inEvent && p.name === 'END' && depth > 0) {
      depth--;
      out.push(line);
      continue;
    }
    if (inEvent && depth === 0 && p.name === 'END' && p.value === 'VEVENT') {
      // Añade lo que no existía.
      if (changes.location && !out.some((l) => l.startsWith('LOCATION'))) out.push(`LOCATION:${escapeText(changes.location)}`);
      if (changes.description && !out.some((l) => l.startsWith('DESCRIPTION'))) out.push(`DESCRIPTION:${escapeText(changes.description)}`);
      inEvent = false;
      done = true;
      out.push(line);
      continue;
    }
    if (inEvent && depth === 0) {
      if (p.name === 'SUMMARY' && changes.title !== undefined) {
        out.push(`SUMMARY:${escapeText(changes.title)}`);
        continue;
      }
      if (p.name === 'LOCATION' && changes.location !== undefined) {
        if (changes.location) out.push(`LOCATION:${escapeText(changes.location)}`);
        continue;
      }
      if (p.name === 'DESCRIPTION' && changes.description !== undefined) {
        if (changes.description) out.push(`DESCRIPTION:${escapeText(changes.description)}`);
        continue;
      }
      if ((p.name === 'DTSTART' || p.name === 'DTEND' || p.name === 'DURATION') && changes.start) {
        if (p.name === 'DTSTART') {
          if (changes.allDay) out.push(`DTSTART;VALUE=DATE:${compact(changes.start)}`, `DTEND;VALUE=DATE:${compact(changes.end)}`);
          else out.push(`DTSTART;TZID=${SERVER_TZ}:${compact(changes.start)}00`, `DTEND;TZID=${SERVER_TZ}:${compact(changes.end)}00`);
        }
        continue;
      }
      if (p.name === 'DTSTAMP' || p.name === 'LAST-MODIFIED') {
        out.push(`${p.name}:${utcStamp()}`);
        continue;
      }
      if (p.name === 'SEQUENCE') {
        out.push(`SEQUENCE:${(Number(p.value) || 0) + 1}`);
        continue;
      }
    }
    out.push(line);
  }
  return out.map(fold).join('\r\n') + '\r\n';
}

/** Regla de una tarea → RRULE. */
export function ruleToRRule(rule, allDay) {
  if (!rule) return null;
  const parts = [`FREQ=${rule.freq.toUpperCase()}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.freq === 'weekly' && rule.byweekday?.length) {
    const names = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
    parts.push(`BYDAY=${rule.byweekday.map((d) => names[d]).join(',')}`);
  }
  if (rule.until) parts.push(`UNTIL=${allDay ? compact(rule.until) : compact(rule.until) + 'T235959Z'}`);
  return parts.join(';');
}

export const newUid = () => `${crypto.randomUUID()}@nicole-organizada`;
