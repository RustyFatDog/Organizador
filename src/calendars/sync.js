/**
 * Sincronización con Google Calendar e iCloud en los dos sentidos:
 *  - Entrada: cada SYNC_MINUTES se leen los eventos de los calendarios visibles (ventana de -90 a +400 días).
 *  - Salida: las tareas con fecha se crean/actualizan/borran como eventos en el calendario elegido.
 *    Si se mueve o renombra ese evento desde Google/iCloud, la tarea se actualiza aquí.
 *  - Los eventos de Google/iCloud (sin repetición) se pueden crear, mover y borrar desde la app.
 */
import crypto from 'node:crypto';
import express from 'express';
import { db, getSetting, setSetting, tx } from '../db.js';
import { bus } from '../events.js';
import { addDays, today, ymd } from '../dates.js';
import { getTask, updateTask } from '../tasks.js';
import { ruleToRRule, newUid } from './ical.js';
import * as google from './google.js';
import * as icloud from './icloud.js';

const providers = { google, icloud };
const SYNC_MINUTES = Math.max(2, Number(process.env.SYNC_MINUTES) || 5);
const PAST_DAYS = 90;
const FUTURE_DAYS = 400;

const loadAccount = (row) => (row ? { ...row, credentials: JSON.parse(row.credentials) } : null);
const accounts = () => db.prepare('SELECT * FROM cal_accounts ORDER BY id').all().map(loadAccount);
const account = (id) => loadAccount(db.prepare('SELECT * FROM cal_accounts WHERE id = ?').get(id));
const calendar = (id) => db.prepare('SELECT * FROM calendars WHERE id = ?').get(id);

// Una operación de sincronización a la vez.
let chain = Promise.resolve();
const serial = (fn) => (chain = chain.then(fn, fn));

// ---------- tarea → evento ----------

function taskToEvent(task) {
  const done = !task.recurrence && task.status === 'done';
  const subs = task.subtasks.map((s) => `${s.done ? '☑' : '☐'} ${s.title}`).join('\n');
  const description = [task.notes, subs, 'Tarea de Nicole Organizada'].filter(Boolean).join('\n\n');
  let start;
  let end;
  if (task.due_time) {
    start = `${task.due_date}T${task.due_time}`;
    const [y, m, d] = task.due_date.split('-').map(Number);
    const [hh, mm] = task.due_time.split(':').map(Number);
    const e = new Date(y, m - 1, d, hh, mm + task.duration_min);
    end = `${ymd(e)}T${String(e.getHours()).padStart(2, '0')}:${String(e.getMinutes()).padStart(2, '0')}`;
  } else {
    start = task.due_date;
    end = addDays(task.due_date, 1);
  }
  const exdates = task.recurrence ? db.prepare('SELECT date FROM task_skip WHERE task_id = ? ORDER BY date').all(task.id).map((r) => r.date) : [];
  return {
    title: (done ? '✓ ' : '') + task.title,
    description,
    allDay: !task.due_time,
    start,
    end,
    rrule: ruleToRRule(task.recurrence, !task.due_time),
    exdates,
    taskId: task.id,
  };
}

function targetCalendar(task) {
  const map = getSetting('category_calendars', {});
  const id = (task.category_id && map[task.category_id]) || getSetting('task_calendar', null);
  const cal = id ? calendar(Number(id)) : null;
  return cal && !cal.read_only ? cal : null;
}

const hashOf = (calId, ev) => crypto.createHash('sha256').update(JSON.stringify([calId, ev])).digest('hex');

async function pushTask(taskId) {
  const task = getTask(taskId);
  let link = db.prepare('SELECT * FROM task_links WHERE task_id = ?').get(taskId);
  const target = task && task.due_date && task.sync_calendar ? targetCalendar(task) : null;

  // Ya no debe estar en ningún calendario (o cambió de calendario): borrar el evento anterior.
  if (link && (!target || link.calendar_id !== target.id)) {
    const cal = calendar(link.calendar_id);
    if (cal) {
      const acc = account(cal.account_id);
      await providers[acc.provider].deleteEvent(acc, cal, link).catch((e) => console.warn('[calendario]', e.message));
    }
    db.prepare('DELETE FROM task_links WHERE task_id = ?').run(taskId);
    link = null;
  }
  if (!target) return;

  const ev = taskToEvent(task);
  const hash = hashOf(target.id, ev);
  if (link && link.pushed_hash === hash) return;
  const acc = account(target.account_id);
  const p = providers[acc.provider];

  if (link) {
    const r = await p.replaceEvent(acc, target, link, ev);
    if (r) {
      db.prepare('UPDATE task_links SET etag = ?, pushed_hash = ? WHERE task_id = ?').run(r.etag ?? null, hash, taskId);
      return;
    }
    // Lo borraron fuera: se vuelve a crear.
    db.prepare('DELETE FROM task_links WHERE task_id = ?').run(taskId);
  }
  const r = await p.createEvent(acc, target, { ...ev, uid: acc.provider === 'icloud' ? newUid() : undefined });
  db.prepare('INSERT OR REPLACE INTO task_links (task_id, calendar_id, remote_id, href, etag, pushed_hash) VALUES (?, ?, ?, ?, ?, ?)').run(
    taskId,
    target.id,
    r.remote_id,
    r.href ?? null,
    r.etag ?? null,
    hash
  );
}

const pendingPush = new Map();

function schedulePush(taskId) {
  clearTimeout(pendingPush.get(taskId));
  pendingPush.set(
    taskId,
    setTimeout(() => {
      pendingPush.delete(taskId);
      serial(() =>
        pushTask(taskId).catch((e) => {
          console.warn(`[calendario] tarea ${taskId}:`, e.message);
          setError(e.message);
        })
      );
    }, 1500)
  );
}

bus.on('task-saved', (id) => {
  if (accounts().length) schedulePush(id);
});

bus.on('task-deleted', ({ link }) => {
  if (!link) return;
  serial(async () => {
    const cal = calendar(link.calendar_id);
    if (!cal) return;
    const acc = account(cal.account_id);
    await providers[acc.provider].deleteEvent(acc, cal, link).catch((e) => console.warn('[calendario]', e.message));
  });
});

let lastError = null;
const setError = (m) => (lastError = m ? { message: m, at: new Date().toISOString() } : null);

// ---------- evento → tarea (cambios hechos en Google/iCloud) ----------

function localParts(ev) {
  if (ev.all_day) return { date: ev.start, time: null, duration: null };
  const s = new Date(ev.start);
  const e = new Date(ev.end);
  return {
    date: ymd(s),
    time: `${String(s.getHours()).padStart(2, '0')}:${String(s.getMinutes()).padStart(2, '0')}`,
    duration: Math.max(5, Math.round((e - s) / 60000)),
  };
}

function applyRemoteChange(link, ev) {
  if (ev.recurring || link.etag === ev.etag) return;
  const task = getTask(link.task_id);
  if (!task || task.recurrence) return;
  const p = localParts(ev);
  const title = ev.title.replace(/^✓\s*/, '').trim();
  const changes = {};
  if (p.date !== task.due_date) changes.due_date = p.date;
  if ((p.time || null) !== (task.due_time || null)) changes.due_time = p.time;
  if (p.duration && p.duration !== task.duration_min) changes.duration_min = p.duration;
  if (title && title !== task.title) changes.title = title;
  db.prepare('UPDATE task_links SET etag = ? WHERE task_id = ?').run(ev.etag ?? null, link.task_id);
  if (!Object.keys(changes).length) return;
  const updated = updateTask(task.id, changes);
  // Que no se vuelva a enviar lo que acaba de llegar.
  const cal = calendar(link.calendar_id);
  db.prepare('UPDATE task_links SET pushed_hash = ? WHERE task_id = ?').run(hashOf(cal.id, taskToEvent(updated)), task.id);
  clearTimeout(pendingPush.get(task.id));
  pendingPush.delete(task.id);
  console.log(`[calendario] tarea "${updated.title}" actualizada desde ${cal.name}`);
}

// ---------- lectura de calendarios ----------

async function syncAccount(acc) {
  const p = providers[acc.provider];
  const remote = await p.listCalendars(acc);

  tx(() => {
    const seen = new Set();
    for (const c of remote) {
      seen.add(c.remote_id);
      db.prepare(
        `INSERT INTO calendars (account_id, remote_id, name, color, read_only) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(account_id, remote_id) DO UPDATE SET name = excluded.name, read_only = excluded.read_only`
      ).run(acc.id, c.remote_id, c.name, c.color, c.read_only);
    }
    for (const c of db.prepare('SELECT * FROM calendars WHERE account_id = ?').all(acc.id)) {
      if (!seen.has(c.remote_id)) db.prepare('DELETE FROM calendars WHERE id = ?').run(c.id);
    }
  });

  const from = addDays(today(), -PAST_DAYS);
  const to = addDays(today(), FUTURE_DAYS);
  const links = db.prepare('SELECT * FROM task_links').all();
  const linkByRemote = new Map(links.map((l) => [`${l.calendar_id}|${l.remote_id}`, l]));
  const linkByTask = new Map(links.map((l) => [String(l.task_id), l]));

  for (const cal of db.prepare('SELECT * FROM calendars WHERE account_id = ?').all(acc.id)) {
    const hasLinks = links.some((l) => l.calendar_id === cal.id);
    if (!cal.visible && !hasLinks) {
      db.prepare('DELETE FROM cal_events WHERE calendar_id = ?').run(cal.id);
      continue;
    }
    const events = await p.fetchEvents(acc, cal, from, to);
    const seenLinks = new Set();
    const own = [];
    for (const ev of events) {
      const link = linkByRemote.get(`${cal.id}|${ev.uid}`) || linkByRemote.get(`${cal.id}|${ev.remote_id}`) || (ev.taskId && linkByTask.get(String(ev.taskId)));
      if (link || ev.taskId) {
        if (link) {
          seenLinks.add(link.task_id);
          applyRemoteChange(link, ev);
        }
        continue; // la tarea ya se muestra como tarea
      }
      own.push(ev);
    }
    // Eventos de tareas borrados desde Google/iCloud: la tarea deja de sincronizarse (no se borra).
    for (const l of links.filter((l) => l.calendar_id === cal.id && !seenLinks.has(l.task_id))) {
      const t = getTask(l.task_id);
      if (t && t.due_date && !t.recurrence && t.due_date >= from && t.due_date <= to) {
        db.prepare('DELETE FROM task_links WHERE task_id = ?').run(l.task_id);
        db.prepare('UPDATE tasks SET sync_calendar = 0 WHERE id = ?').run(l.task_id);
        console.log(`[calendario] el evento de "${t.title}" se borró en ${cal.name}; la tarea se queda solo en la app`);
      }
    }
    tx(() => {
      db.prepare('DELETE FROM cal_events WHERE calendar_id = ?').run(cal.id);
      if (!cal.visible) return;
      const ins = db.prepare(
        `INSERT OR REPLACE INTO cal_events (calendar_id, remote_id, series_id, href, etag, title, location, description, start, end, all_day, recurring)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const e of own) ins.run(cal.id, e.remote_id, e.series_id, e.href, e.etag, e.title, e.location, e.description, e.start, e.end, e.all_day, e.recurring);
    });
  }
  db.prepare("UPDATE cal_accounts SET last_sync = datetime('now'), last_error = NULL WHERE id = ?").run(acc.id);
}

const DEFAULT_NAMES = ['calendario', 'calendar', 'personal', 'casa', 'home', 'tareas', 'nicole'];
const plain = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Si todavía no se ha elegido dónde van las tareas, se elige un calendario con permiso de escritura. */
function ensureTaskCalendar() {
  if (getSetting('task_calendar', null) || getSetting('task_calendar_chosen', false)) return false;
  const writable = db
    .prepare('SELECT c.*, a.provider, a.name AS account_name FROM calendars c JOIN cal_accounts a ON a.id = c.account_id WHERE c.read_only = 0 ORDER BY a.id, c.id')
    .all();
  if (!writable.length) return false;
  const pick =
    writable.find((c) => c.provider === 'google' && c.remote_id === c.account_name) || // calendario principal de Google
    DEFAULT_NAMES.map((n) => writable.find((c) => plain(c.name) === n)).find(Boolean) ||
    writable[0];
  setSetting('task_calendar', pick.id);
  console.log(`[calendario] las tareas se enviarán a "${pick.name}" (se puede cambiar en Ajustes)`);
  return true;
}

/** Tareas con fecha que deberían estar en un calendario y aún no lo están. */
function pushMissing() {
  const rows = db
    .prepare('SELECT t.id FROM tasks t LEFT JOIN task_links l ON l.task_id = t.id WHERE t.due_date IS NOT NULL AND t.sync_calendar = 1 AND l.task_id IS NULL')
    .all();
  for (const { id } of rows) {
    const t = getTask(id);
    if (t && targetCalendar(t) && !pendingPush.has(id)) schedulePush(id);
  }
}

export function syncAll() {
  return serial(async () => {
    for (const acc of accounts()) {
      try {
        await syncAccount(acc);
      } catch (e) {
        console.warn(`[calendario] ${acc.name}:`, e.message);
        db.prepare('UPDATE cal_accounts SET last_error = ? WHERE id = ?').run(e.message, acc.id);
      }
    }
    ensureTaskCalendar();
    pushMissing();
    bus.emit('change', 'calendar');
  });
}

/** Envía a los calendarios las tareas que aún no están (p. ej. tras elegir calendario de destino). */
function pushAllTasks() {
  for (const { id } of db.prepare('SELECT id FROM tasks WHERE due_date IS NOT NULL').all()) schedulePush(id);
}

export function startCalendarSync() {
  setTimeout(() => syncAll(), 3000).unref();
  setInterval(() => syncAll(), SYNC_MINUTES * 60000).unref();
}

// ---------- API ----------

export const calendarsApi = express.Router();
calendarsApi.use(express.json({ limit: '50kb' }));

const oauthStates = new Map(); // state -> caduca

calendarsApi.get('/', (_req, res) => {
  res.json({
    accounts: db.prepare('SELECT id, provider, name, last_sync, last_error FROM cal_accounts ORDER BY id').all(),
    calendars: db.prepare('SELECT * FROM calendars ORDER BY account_id, name').all(),
    taskCalendar: getSetting('task_calendar', null),
    categoryCalendars: getSetting('category_calendars', {}),
    google: { configured: google.isConfigured(), redirectUri: google.isConfigured() ? google.redirectUri() : null },
    lastError,
  });
});

calendarsApi.get('/google/connect', (_req, res) => {
  if (!google.isConfigured()) return res.status(400).send('Falta configurar GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET y PUBLIC_URL');
  const state = crypto.randomBytes(16).toString('hex');
  oauthStates.set(state, Date.now() + 10 * 60000);
  res.redirect(google.authUrl(state));
});

calendarsApi.get('/google/callback', async (req, res) => {
  const { state, code, error } = req.query;
  const valid = oauthStates.get(state) > Date.now();
  oauthStates.delete(state);
  if (error || !valid || !code) return res.redirect(`/#ajustes?error=${encodeURIComponent(error || 'No se pudo conectar con Google')}`);
  try {
    const { email, credentials } = await google.exchangeCode(String(code));
    const existing = db.prepare("SELECT id FROM cal_accounts WHERE provider = 'google' AND name = ?").get(email);
    if (existing) db.prepare('UPDATE cal_accounts SET credentials = ?, last_error = NULL WHERE id = ?').run(JSON.stringify(credentials), existing.id);
    else db.prepare("INSERT INTO cal_accounts (provider, name, credentials) VALUES ('google', ?, ?)").run(email, JSON.stringify(credentials));
    await syncAll();
    res.redirect('/#ajustes?ok=google');
  } catch (e) {
    res.redirect(`/#ajustes?error=${encodeURIComponent(e.message)}`);
  }
});

calendarsApi.post('/icloud', async (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '').trim();
  if (!username || !password) return res.status(400).json({ error: 'Faltan el Apple ID o la contraseña de app' });
  try {
    const creds = { username, password };
    Object.assign(creds, await icloud.discover(creds));
    const existing = db.prepare("SELECT id FROM cal_accounts WHERE provider = 'icloud' AND name = ?").get(username);
    if (existing) db.prepare('UPDATE cal_accounts SET credentials = ?, last_error = NULL WHERE id = ?').run(JSON.stringify(creds), existing.id);
    else db.prepare("INSERT INTO cal_accounts (provider, name, credentials) VALUES ('icloud', ?, ?)").run(username, JSON.stringify(creds));
    await syncAll();
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

calendarsApi.delete('/accounts/:id', (req, res) => {
  const id = Number(req.params.id);
  const calIds = db.prepare('SELECT id FROM calendars WHERE account_id = ?').all(id).map((c) => c.id);
  const map = getSetting('category_calendars', {});
  for (const k of Object.keys(map)) if (calIds.includes(Number(map[k]))) delete map[k];
  setSetting('category_calendars', map);
  if (calIds.includes(Number(getSetting('task_calendar')))) {
    setSetting('task_calendar', null);
    setSetting('task_calendar_chosen', false);
  }
  db.prepare('DELETE FROM cal_accounts WHERE id = ?').run(id);
  bus.emit('change', 'calendar');
  res.json({ ok: true });
});

calendarsApi.patch('/calendars/:id', (req, res) => {
  const cal = calendar(Number(req.params.id));
  if (!cal) return res.status(404).json({ error: 'No existe' });
  const visible = req.body?.visible === undefined ? cal.visible : req.body.visible ? 1 : 0;
  const color = /^#[0-9a-f]{6}$/i.test(req.body?.color) ? req.body.color : cal.color;
  db.prepare('UPDATE calendars SET visible = ?, color = ? WHERE id = ?').run(visible, color, cal.id);
  if (visible !== cal.visible) syncAll();
  bus.emit('change', 'calendar');
  res.json({ ok: true });
});

calendarsApi.post('/settings', (req, res) => {
  const { taskCalendar, categoryCalendars } = req.body ?? {};
  if (taskCalendar !== undefined) {
    setSetting('task_calendar', taskCalendar ? Number(taskCalendar) : null);
    setSetting('task_calendar_chosen', true);
  }
  if (categoryCalendars && typeof categoryCalendars === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(categoryCalendars)) if (v) clean[Number(k)] = Number(v);
    setSetting('category_calendars', clean);
  }
  pushAllTasks();
  res.json({ ok: true });
});

calendarsApi.post('/sync', async (_req, res) => {
  await syncAll();
  res.json({ ok: true });
});

calendarsApi.get('/events', (req, res) => {
  const from = String(req.query.from || today());
  const to = String(req.query.to || addDays(from, 31));
  const rows = db
    .prepare(
      `SELECT e.*, c.name AS calendar_name, c.color, c.read_only, a.provider
       FROM cal_events e JOIN calendars c ON c.id = e.calendar_id JOIN cal_accounts a ON a.id = c.account_id
       WHERE c.visible = 1 AND e.start < ? AND e.end > ? ORDER BY e.start`
    )
    .all(`${addDays(to, 1)}T23:59:59`, from);
  res.json({ events: rows });
});

function cleanEventInput(b) {
  const title = String(b.title ?? '').trim().slice(0, 300);
  const allDay = Boolean(b.allDay);
  const re = allDay ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
  if (b.start !== undefined && (!re.test(b.start) || !re.test(b.end) || b.end <= b.start)) throw new Error('Fechas no válidas');
  return {
    ...(b.title !== undefined ? { title: title || '(sin título)' } : {}),
    ...(b.location !== undefined ? { location: String(b.location).slice(0, 300) } : {}),
    ...(b.description !== undefined ? { description: String(b.description).slice(0, 5000) } : {}),
    ...(b.start !== undefined ? { allDay, start: b.start, end: b.end } : {}),
  };
}

calendarsApi.post('/events', async (req, res) => {
  try {
    const cal = calendar(Number(req.body?.calendar_id));
    if (!cal || cal.read_only) throw new Error('Elige un calendario en el que se pueda escribir');
    const ev = cleanEventInput(req.body);
    if (!ev.start) throw new Error('Faltan las fechas');
    const acc = account(cal.account_id);
    await serial(() => providers[acc.provider].createEvent(acc, cal, { title: '(sin título)', ...ev, uid: acc.provider === 'icloud' ? newUid() : undefined }));
    await syncAll();
    res.status(201).json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

calendarsApi.patch('/events/:id', async (req, res) => {
  try {
    const ev = db.prepare('SELECT * FROM cal_events WHERE id = ?').get(Number(req.params.id));
    if (!ev) return res.status(404).json({ error: 'No existe' });
    const cal = calendar(ev.calendar_id);
    if (cal.read_only) throw new Error('Este calendario es de solo lectura');
    if (ev.recurring) throw new Error('Los eventos que se repiten se cambian desde Google o desde el Calendario de Apple');
    const acc = account(cal.account_id);
    await serial(() => providers[acc.provider].patchEvent(acc, cal, ev, cleanEventInput(req.body ?? {})));
    await syncAll();
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

calendarsApi.delete('/events/:id', async (req, res) => {
  try {
    const ev = db.prepare('SELECT * FROM cal_events WHERE id = ?').get(Number(req.params.id));
    if (!ev) return res.status(404).json({ error: 'No existe' });
    const cal = calendar(ev.calendar_id);
    if (cal.read_only) throw new Error('Este calendario es de solo lectura');
    if (ev.recurring) throw new Error('Los eventos que se repiten se borran desde Google o desde el Calendario de Apple');
    const acc = account(cal.account_id);
    await serial(() => providers[acc.provider].deleteEvent(acc, cal, { remote_id: ev.remote_id, href: ev.href }));
    db.prepare('DELETE FROM cal_events WHERE id = ?').run(ev.id);
    bus.emit('change', 'calendar');
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
