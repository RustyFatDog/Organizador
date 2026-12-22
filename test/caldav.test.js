// Sincronización con un servidor CalDAV simulado (como iCloud): descubrimiento, lectura,
// envío de tareas y cambios hechos "desde el iPhone".
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nicole-caldav-'));
process.env.TZ = 'Europe/Madrid';

const AUTH = 'Basic ' + Buffer.from('nicole@icloud.com:abcd-efgh').toString('base64');
const store = new Map(); // href -> { ics, etag }
let etagN = 1;
const requests = [];

const day = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
};

store.set('/123/calendars/home/reunion.ics', {
  etag: '"e0"',
  ics: ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:reunion', 'SUMMARY:Reunión & café', `DTSTART;TZID=Europe/Madrid:${day(1)}T100000`, `DTEND;TZID=Europe/Madrid:${day(1)}T110000`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'),
});

const ms = (inner) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav" xmlns:ic="http://apple.com/ns/ical/">${inner}</d:multistatus>`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

let base; // URL del servidor "p01"
const p01 = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    requests.push(`${req.method} ${req.url}`);
    if (req.headers.authorization !== AUTH) return res.writeHead(401).end();
    const send = (status, xml, headers = {}) => res.writeHead(status, { 'Content-Type': 'application/xml', ...headers }).end(xml);
    if (req.method === 'PROPFIND' && req.url === '/') return send(207, ms(`<d:response><d:href>/</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/123/principal/</d:href></d:current-user-principal></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
    if (req.method === 'PROPFIND' && req.url === '/123/principal/') return send(207, ms(`<d:response><d:href>/123/principal/</d:href><d:propstat><d:prop><cal:calendar-home-set><d:href>${base}/123/calendars/</d:href></cal:calendar-home-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
    if (req.method === 'PROPFIND' && req.url === '/123/calendars/') {
      return send(
        207,
        ms(
          `<d:response><d:href>/123/calendars/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>` +
            `<d:response><d:href>/123/calendars/home/</d:href><d:propstat><d:prop><d:displayname>Casa</d:displayname><d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><ic:calendar-color>#FF2968FF</ic:calendar-color><cal:supported-calendar-component-set><cal:comp name="VEVENT"/></cal:supported-calendar-component-set><d:current-user-privilege-set><d:privilege><d:write/></d:privilege></d:current-user-privilege-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>` +
            `<d:response><d:href>/123/calendars/tasks/</d:href><d:propstat><d:prop><d:displayname>Recordatorios</d:displayname><d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><cal:supported-calendar-component-set><cal:comp name="VTODO"/></cal:supported-calendar-component-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
        )
      );
    }
    if (req.method === 'REPORT' && req.url === '/123/calendars/home/') {
      const items = [...store].map(([href, r]) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>${r.etag}</d:getetag><cal:calendar-data>${esc(r.ics)}</cal:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`);
      return send(207, ms(items.join('')));
    }
    if (req.method === 'PUT') {
      if (req.headers['if-none-match'] === '*' && store.has(req.url)) return res.writeHead(412).end();
      const etag = `"e${etagN++}"`;
      store.set(decodeURIComponent(req.url), { ics: body, etag });
      return res.writeHead(201, { ETag: etag }).end();
    }
    if (req.method === 'GET' && store.has(decodeURIComponent(req.url))) {
      const r = store.get(decodeURIComponent(req.url));
      return res.writeHead(200, { ETag: r.etag, 'Content-Type': 'text/calendar' }).end(r.ics);
    }
    if (req.method === 'DELETE') {
      store.delete(decodeURIComponent(req.url));
      return res.writeHead(204).end();
    }
    res.writeHead(404).end();
  });
});
await new Promise((r) => p01.listen(0, '127.0.0.1', r));
base = `http://127.0.0.1:${p01.address().port}`;

// El servidor "raíz" redirige al de la cuenta (como caldav.icloud.com → pXX-caldav.icloud.com).
const root = http.createServer((req, res) => res.writeHead(301, { Location: `${base}/` }).end());
await new Promise((r) => root.listen(0, '127.0.0.1', r));
process.env.ICLOUD_CALDAV_URL = `http://127.0.0.1:${root.address().port}/`;

const { db, setSetting, getSetting } = await import('../src/db.js');
const icloud = await import('../src/calendars/icloud.js');
const sync = await import('../src/calendars/sync.js');
const tasks = await import('../src/tasks.js');

after(() => {
  p01.close();
  root.close();
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let previa;
test('descubre la cuenta siguiendo la redirección con la contraseña', async () => {
  // Tarea creada antes de conectar ningún calendario.
  const d0 = day(3);
  previa = tasks.createTask({ title: 'Tarea previa', due_date: `${d0.slice(0, 4)}-${d0.slice(4, 6)}-${d0.slice(6)}` });
  const found = await icloud.discover({ username: 'nicole@icloud.com', password: 'abcd-efgh' });
  assert.equal(found.home, `${base}/123/calendars/`);
  const creds = { username: 'nicole@icloud.com', password: 'abcd-efgh', ...found };
  db.prepare("INSERT INTO cal_accounts (provider, name, credentials) VALUES ('icloud', 'nicole@icloud.com', ?)").run(JSON.stringify(creds));
});

test('lee calendarios (solo los de eventos) y sus eventos', async () => {
  await sync.syncAll();
  const cals = db.prepare('SELECT * FROM calendars').all();
  assert.deepEqual(cals.map((c) => [c.name, c.color, c.read_only]), [['Casa', '#FF2968', 0]]);
  const evs = db.prepare('SELECT * FROM cal_events').all();
  assert.equal(evs.length, 1);
  assert.equal(evs[0].title, 'Reunión & café');
});

test('al conectar se elige calendario para las tareas y se envían las que ya existían', async () => {
  const cal = db.prepare('SELECT * FROM calendars').get();
  assert.equal(Number(getSetting('task_calendar')), cal.id, 'se elige un calendario sin tener que ir a Ajustes');
  await wait(1800);
  const link = db.prepare('SELECT * FROM task_links WHERE task_id = ?').get(previa.id);
  assert.ok(link, 'la tarea creada antes de conectar ya está en iCloud');
  assert.match(store.get(decodeURIComponent(new URL(link.href).pathname)).ics, /SUMMARY:Tarea previa/);
});

test('una tarea con fecha se crea en iCloud y no se duplica como evento', async () => {
  const cal = db.prepare('SELECT * FROM calendars').get();
  setSetting('task_calendar', cal.id);
  const d = day(2);
  const due = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
  const t = tasks.createTask({ title: 'Dentista', due_date: due, due_time: '17:00', duration_min: 30 });
  await wait(1800);
  await sync.syncAll();
  const link = db.prepare('SELECT * FROM task_links WHERE task_id = ?').get(t.id);
  assert.ok(link, 'la tarea tiene evento enlazado');
  const ics = store.get(decodeURIComponent(new URL(link.href).pathname)).ics;
  assert.match(ics, /SUMMARY:Dentista/);
  assert.match(ics, /X-NICOLE-TASK-ID:/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cal_events').get().n, 1, 'el evento de la tarea no aparece repetido');

  // "Desde el iPhone" se mueve el evento a las 18:30 y se cambia el título.
  const r = store.get(decodeURIComponent(new URL(link.href).pathname));
  r.ics = r.ics.replace(/DTSTART;TZID=[^:]+:(\d{8})T170000/, 'DTSTART;TZID=Europe/Madrid:$1T183000').replace(/DTEND;TZID=[^:]+:(\d{8})T173000/, 'DTEND;TZID=Europe/Madrid:$1T190000').replace('SUMMARY:Dentista', 'SUMMARY:Dentista (revisión)');
  r.etag = '"cambiado"';
  await sync.syncAll();
  const updated = tasks.getTask(t.id);
  assert.equal(updated.due_time, '18:30');
  assert.equal(updated.title, 'Dentista (revisión)');

  // Borrar la tarea en la app borra el evento.
  tasks.deleteTask(t.id);
  await wait(300);
  await sync.syncAll();
  assert.ok(!store.has(decodeURIComponent(new URL(link.href).pathname)));
});

test('editar un evento ajeno conserva el resto de sus datos', async () => {
  const ev = db.prepare("SELECT * FROM cal_events WHERE title LIKE 'Reunión%'").get();
  const acc = { ...db.prepare('SELECT * FROM cal_accounts').get() };
  acc.credentials = JSON.parse(acc.credentials);
  await icloud.patchEvent(acc, null, ev, { title: 'Reunión movida' });
  const ics = store.get('/123/calendars/home/reunion.ics').ics;
  assert.match(ics, /SUMMARY:Reunión movida/);
  assert.match(ics, /UID:reunion/);
  assert.ok(requests.some((r) => r.startsWith('GET /123/calendars/home/reunion.ics')));
});
