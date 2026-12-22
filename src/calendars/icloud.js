/**
 * Calendario de Apple (iCloud) por CalDAV.
 * Necesita el Apple ID y una "contraseña específica de app" (appleid.apple.com → Inicio de sesión y seguridad).
 */
import { buildICS, eventInstances, newUid, parseEvents, patchICS } from './ical.js';

// Se puede usar otro servidor CalDAV (p. ej. para pruebas) con ICLOUD_CALDAV_URL.
const ROOT = process.env.ICLOUD_CALDAV_URL || 'https://caldav.icloud.com/';

function authHeader(creds) {
  return 'Basic ' + Buffer.from(`${creds.username}:${creds.password}`).toString('base64');
}

/** Petición CalDAV siguiendo redirecciones a mano (fetch quita la cabecera Authorization al cambiar de servidor). */
async function dav(creds, method, url, { body, depth, headers = {} } = {}) {
  let target = url;
  for (let i = 0; i < 6; i++) {
    const res = await fetch(target, {
      method,
      redirect: 'manual',
      headers: {
        Authorization: authHeader(creds),
        ...(body ? { 'Content-Type': headers['Content-Type'] || 'application/xml; charset=utf-8' } : {}),
        ...(depth !== undefined ? { Depth: String(depth) } : {}),
        ...headers,
      },
      body,
      signal: AbortSignal.timeout(30000),
    });
    if ([301, 302, 307, 308].includes(res.status) && res.headers.get('location')) {
      target = new URL(res.headers.get('location'), target).href;
      continue;
    }
    if (res.status === 401) throw new Error('iCloud rechazó el usuario o la contraseña de app');
    return { res, url: target };
  }
  throw new Error('Demasiadas redirecciones en iCloud');
}

// ---------- XML muy simple (suficiente para multistatus) ----------

const decode = (s) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#13;/g, '\r')
    .replace(/&#10;/g, '\n')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');

// Quita prefijos y declaraciones de espacio de nombres. iCloud usa comillas simples (xmlns='DAV:').
function stripNs(xml) {
  return xml
    .replace(/<(\/?)[A-Za-z0-9_.-]+:/g, '<$1')
    .replace(/\sxmlns(:[\w.-]+)?=("[^"]*"|'[^']*')/g, '');
}

function tag(xml, name) {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? m[1] : null;
}

function hasTag(xml, name) {
  return new RegExp(`<${name}[\\s/>]`).test(xml);
}

function multistatus(xml) {
  const clean = stripNs(xml);
  const out = [];
  for (const m of clean.matchAll(/<response(?:\s[^>]*)?>([\s\S]*?)<\/response>/g)) {
    const block = m[1];
    const href = decode(tag(block, 'href') ?? '').trim();
    let props = '';
    for (const ps of block.matchAll(/<propstat(?:\s[^>]*)?>([\s\S]*?)<\/propstat>/g)) {
      if (/200/.test(tag(ps[1], 'status') ?? '')) props += tag(ps[1], 'prop') ?? '';
    }
    out.push({ href, props });
  }
  return out;
}

// ---------- descubrimiento ----------

const PROPFIND_PRINCIPAL = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`;

const PROPFIND_HOME = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>`;

const PROPFIND_CALS = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
  <d:prop><d:displayname/><d:resourcetype/><a:calendar-color/><c:supported-calendar-component-set/><d:current-user-privilege-set/></d:prop>
</d:propfind>`;

export async function discover(creds) {
  let { res, url } = await dav(creds, 'PROPFIND', ROOT, { body: PROPFIND_PRINCIPAL, depth: 0 });
  if (res.status !== 207) throw new Error(`iCloud respondió ${res.status} al buscar la cuenta`);
  const principalHref = tag(stripNs(await res.text()), 'current-user-principal');
  const principal = new URL(decode(tag(principalHref ?? '', 'href') ?? '').trim(), url).href;

  ({ res, url } = await dav(creds, 'PROPFIND', principal, { body: PROPFIND_HOME, depth: 0 }));
  if (res.status !== 207) throw new Error(`iCloud respondió ${res.status} al buscar los calendarios`);
  const homeSet = tag(stripNs(await res.text()), 'calendar-home-set');
  const home = new URL(decode(tag(homeSet ?? '', 'href') ?? '').trim(), url).href;
  return { principal, home };
}

export async function listCalendars(account) {
  const creds = account.credentials;
  const { res, url } = await dav(creds, 'PROPFIND', creds.home, { body: PROPFIND_CALS, depth: 1 });
  if (res.status !== 207) throw new Error(`iCloud respondió ${res.status} al listar calendarios`);
  return multistatus(await res.text())
    .filter((r) => hasTag(r.props, 'calendar') && (!hasTag(r.props, 'supported-calendar-component-set') || /name=["']VEVENT["']/.test(r.props)))
    .map((r) => {
      const color = (decode(tag(r.props, 'calendar-color') ?? '').trim().match(/^#[0-9a-f]{6}/i) || ['#4f7cac'])[0];
      const priv = tag(r.props, 'current-user-privilege-set') ?? '';
      return {
        remote_id: new URL(r.href, url).href,
        name: decode(tag(r.props, 'displayname') ?? '').trim() || 'Calendario',
        color,
        read_only: priv && !hasTag(priv, 'write') && !hasTag(priv, 'all') ? 1 : 0,
      };
    });
}

// ---------- eventos ----------

const utc = (ymdStr) => ymdStr.replace(/-/g, '') + 'T000000Z';

export async function fetchEvents(account, cal, from, to) {
  // Pedimos los recursos sin expandir y expandimos aquí: así sabemos qué eventos son series.
  const body = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop><d:getetag/><c:calendar-data/></d:prop>
  <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">
    <c:time-range start="${utc(from)}" end="${utc(to)}"/>
  </c:comp-filter></c:comp-filter></c:filter>
</c:calendar-query>`;
  const { res, url } = await dav(account.credentials, 'REPORT', cal.remote_id, { body, depth: 1 });
  if (res.status !== 207) throw new Error(`iCloud respondió ${res.status} al leer "${cal.name}"`);
  const out = [];
  for (const r of multistatus(await res.text())) {
    const data = tag(r.props, 'calendar-data');
    if (!data) continue;
    const etag = decode(tag(r.props, 'getetag') ?? '').trim();
    const href = new URL(r.href, url).href;
    for (const inst of eventInstances(parseEvents(decode(data)), from, to)) {
      out.push({
        remote_id: inst.remoteId,
        series_id: inst.recurring ? inst.uid : null,
        href,
        etag,
        title: inst.title,
        location: inst.location,
        description: inst.description,
        start: inst.start,
        end: inst.end,
        all_day: inst.all_day,
        recurring: inst.recurring ? 1 : 0,
        uid: inst.uid,
        taskId: inst.taskId,
      });
    }
  }
  return out;
}

export async function createEvent(account, cal, ev) {
  const uid = ev.uid || newUid();
  const href = new URL(`${encodeURIComponent(uid)}.ics`, cal.remote_id.endsWith('/') ? cal.remote_id : cal.remote_id + '/').href;
  const { res } = await dav(account.credentials, 'PUT', href, {
    body: buildICS({ ...ev, uid }),
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'If-None-Match': '*' },
  });
  if (!res.ok) throw new Error(`iCloud no guardó el evento (${res.status})`);
  return { remote_id: uid, href, etag: res.headers.get('etag') };
}

/** Reemplaza un evento que creó la app (tareas). */
export async function replaceEvent(account, _cal, link, ev) {
  const { res } = await dav(account.credentials, 'PUT', link.href, {
    body: buildICS({ ...ev, uid: link.remote_id }),
    headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`iCloud no actualizó el evento (${res.status})`);
  return { etag: res.headers.get('etag') };
}

/** Modifica un evento ajeno conservando el resto de sus datos (alarmas, invitados...). */
export async function patchEvent(account, _cal, ev, changes) {
  const { res } = await dav(account.credentials, 'GET', ev.href);
  if (!res.ok) throw new Error(`No se pudo leer el evento de iCloud (${res.status})`);
  const text = patchICS(await res.text(), changes);
  const put = await dav(account.credentials, 'PUT', ev.href, {
    body: text,
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', ...(res.headers.get('etag') ? { 'If-Match': res.headers.get('etag') } : {}) },
  });
  if (!put.res.ok) throw new Error(`iCloud no actualizó el evento (${put.res.status})`);
}

export async function deleteEvent(account, _cal, link) {
  const { res } = await dav(account.credentials, 'DELETE', link.href);
  if (!res.ok && res.status !== 404) throw new Error(`iCloud no borró el evento (${res.status})`);
}
