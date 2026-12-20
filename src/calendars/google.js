/**
 * Google Calendar por su API REST con OAuth 2.0.
 * Hace falta un "ID de cliente OAuth" (tipo aplicación web) de Google Cloud: ver README.
 */
import { db } from '../db.js';
import { SERVER_TZ } from './ical.js';

const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar'];
const API = 'https://www.googleapis.com/calendar/v3';

export function isConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.PUBLIC_URL);
}

export function redirectUri() {
  return `${String(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/api/calendars/google/callback`;
}

export function authUrl(state) {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function tokenRequest(params) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      ...params,
    }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google: ${data.error_description || data.error || res.status}`);
  return data;
}

/** Intercambia el código de la vuelta de Google por los tokens y el correo de la cuenta. */
export async function exchangeCode(code) {
  const t = await tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri() });
  if (!t.refresh_token) throw new Error('Google no devolvió permiso permanente. Quita el acceso de la app en tu cuenta de Google y vuelve a conectar.');
  const info = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${t.access_token}` },
  }).then((r) => r.json()).catch(() => ({}));
  return {
    email: info.email || 'Google',
    credentials: { refresh_token: t.refresh_token, access_token: t.access_token, expires_at: Date.now() + (t.expires_in - 60) * 1000 },
  };
}

async function accessToken(account) {
  const c = account.credentials;
  if (c.access_token && c.expires_at > Date.now()) return c.access_token;
  const t = await tokenRequest({ refresh_token: c.refresh_token, grant_type: 'refresh_token' });
  c.access_token = t.access_token;
  c.expires_at = Date.now() + (t.expires_in - 60) * 1000;
  db.prepare('UPDATE cal_accounts SET credentials = ? WHERE id = ?').run(JSON.stringify(c), account.id);
  return c.access_token;
}

async function call(account, method, path, { query, body } = {}) {
  const url = `${API}${path}${query ? '?' + new URLSearchParams(query) : ''}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${await accessToken(account)}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Google: ${data.error?.message || res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function listCalendars(account) {
  const out = [];
  let pageToken;
  do {
    const data = await call(account, 'GET', '/users/me/calendarList', { query: { maxResults: '250', ...(pageToken ? { pageToken } : {}) } });
    for (const c of data.items ?? []) {
      out.push({
        remote_id: c.id,
        name: c.summaryOverride || c.summary,
        color: c.backgroundColor || '#4f7cac',
        read_only: ['owner', 'writer'].includes(c.accessRole) ? 0 : 1,
      });
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return out;
}

const enc = encodeURIComponent;

export async function fetchEvents(account, cal, from, to) {
  const out = [];
  let pageToken;
  do {
    const data = await call(account, 'GET', `/calendars/${enc(cal.remote_id)}/events`, {
      query: {
        timeMin: new Date(`${from}T00:00:00Z`).toISOString(),
        timeMax: new Date(`${to}T23:59:59Z`).toISOString(),
        singleEvents: 'true',
        maxResults: '2500',
        ...(pageToken ? { pageToken } : {}),
      },
    });
    for (const e of data.items ?? []) {
      if (e.status === 'cancelled' || !e.start) continue;
      const allDay = Boolean(e.start.date);
      out.push({
        remote_id: e.id,
        series_id: e.recurringEventId || null,
        href: null,
        etag: e.etag,
        title: e.summary || '(sin título)',
        location: e.location || '',
        description: e.description || '',
        start: allDay ? e.start.date : new Date(e.start.dateTime).toISOString(),
        end: allDay ? e.end.date : new Date(e.end.dateTime).toISOString(),
        all_day: allDay ? 1 : 0,
        recurring: e.recurringEventId ? 1 : 0,
        uid: e.recurringEventId || e.id,
        taskId: e.extendedProperties?.private?.nicoleTaskId || null,
      });
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return out;
}

function toGoogle(ev) {
  const when = ev.allDay
    ? { start: { date: ev.start }, end: { date: ev.end } }
    : { start: { dateTime: `${ev.start}:00`, timeZone: SERVER_TZ }, end: { dateTime: `${ev.end}:00`, timeZone: SERVER_TZ } };
  const body = { summary: ev.title, description: ev.description || '', location: ev.location || '', ...when };
  if (ev.rrule !== undefined) {
    const rec = [];
    if (ev.rrule) rec.push(`RRULE:${ev.rrule}`);
    if (ev.rrule && ev.exdates?.length) {
      const c = (s) => s.replace(/[-:]/g, '');
      rec.push(
        ev.allDay
          ? `EXDATE;VALUE=DATE:${ev.exdates.map(c).join(',')}`
          : `EXDATE;TZID=${SERVER_TZ}:${ev.exdates.map((d) => `${c(d)}T${c(ev.start.slice(11))}00`).join(',')}`
      );
    }
    body.recurrence = rec;
  }
  if (ev.taskId) body.extendedProperties = { private: { nicoleTaskId: String(ev.taskId) } };
  return body;
}

export async function createEvent(account, cal, ev) {
  const e = await call(account, 'POST', `/calendars/${enc(cal.remote_id)}/events`, { body: toGoogle(ev) });
  return { remote_id: e.id, href: null, etag: e.etag };
}

export async function replaceEvent(account, cal, link, ev) {
  try {
    const e = await call(account, 'PUT', `/calendars/${enc(cal.remote_id)}/events/${enc(link.remote_id)}`, { body: toGoogle(ev) });
    return { etag: e.etag };
  } catch (err) {
    if (err.status === 404 || err.status === 410) return null;
    throw err;
  }
}

export async function patchEvent(account, cal, ev, changes) {
  const body = {};
  if (changes.title !== undefined) body.summary = changes.title;
  if (changes.location !== undefined) body.location = changes.location;
  if (changes.description !== undefined) body.description = changes.description;
  if (changes.start) Object.assign(body, toGoogle({ ...changes, title: changes.title ?? ev.title }));
  delete body.recurrence;
  if (changes.title === undefined) delete body.summary;
  if (changes.description === undefined) delete body.description;
  if (changes.location === undefined) delete body.location;
  await call(account, 'PATCH', `/calendars/${enc(cal.remote_id)}/events/${enc(ev.remote_id)}`, { body });
}

export async function deleteEvent(account, cal, link) {
  try {
    await call(account, 'DELETE', `/calendars/${enc(cal.remote_id)}/events/${enc(link.remote_id)}`);
  } catch (err) {
    if (err.status !== 404 && err.status !== 410) throw err;
  }
}
