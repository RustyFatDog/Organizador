import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nicole-morning-'));
process.env.TZ = 'Europe/Madrid';

const { db, setSetting } = await import('../src/db.js');
const { today } = await import('../src/dates.js');
const tasks = await import('../src/tasks.js');
const finance = await import('../src/finance.js');
const { checkReminders, morningSummary } = await import('../src/reminders.js');

const DAY = '2027-03-10'; // Madrid: UTC+1
db.exec(`INSERT INTO cal_accounts (id, provider, name, credentials) VALUES (1, 'google', 'x', '{}');
  INSERT INTO calendars (id, account_id, remote_id, name, visible) VALUES (1, 1, 'a', 'A', 1), (2, 1, 'b', 'Oculto', 0);`);
let n = 0;
const event = (title, start, end, allDay = 0, cal = 1) =>
  db.prepare('INSERT INTO cal_events (calendar_id, remote_id, title, start, end, all_day) VALUES (?, ?, ?, ?, ?, ?)').run(cal, `e${n++}`, title, start, end, allDay);

test('resumen: null si no hay nada', () => assert.equal(morningSummary(DAY), null));

test('resumen: tareas, eventos y pagos del día en orden', () => {
  tasks.createTask({ title: 'Comprar pan', due_date: DAY });
  tasks.createTask({ title: 'Gimnasio', due_date: DAY, due_time: '18:00' });
  const done = tasks.createTask({ title: 'Ya hecha', due_date: DAY });
  tasks.setDone(done.id, DAY, true);
  event('Dentista', '2027-03-10T08:30:00.000Z', '2027-03-10T09:00:00.000Z');
  event('Pasada la medianoche', '2027-03-10T23:30:00.000Z', '2027-03-11T00:30:00.000Z'); // ya es día 11 en Madrid
  event('Festivo de ayer', '2027-03-09', '2027-03-10', 1);
  event('Oculto', '2027-03-10', '2027-03-11', 1, 2);
  finance.saveRecurring(null, { name: 'Netflix', kind: 'expense', amount: 1299, account_id: 1, day: 10, start_month: '2027-03' });

  const s = morningSummary(DAY);
  assert.equal(s.title, 'Hoy: 2 tareas, 1 evento y 1 pago');
  assert.deepEqual(s.body.replace(/\u00a0/g, ' ').split('\n'), ['09:30 Dentista', '18:00 Gimnasio', 'Comprar pan', 'Pago: Netflix, 12,99 €']);
});

test('resumen: con muchas cosas corta en 6 líneas', () => {
  for (let i = 0; i < 8; i++) tasks.createTask({ title: `T${i}`, due_date: '2027-04-01' });
  const lines = morningSummary('2027-04-01').body.split('\n');
  assert.equal(lines.length, 6);
  assert.equal(lines.at(-1), 'y 3 más');
});

test('resumen: una vez al día, a su hora, y nunca si está quitado', async () => {
  const sent = () => db.prepare("SELECT COUNT(*) AS n FROM sent_alerts WHERE key LIKE 'morning:%'").get().n;
  const [y, m, d] = today().split('-').map(Number);
  const at = (h, min) => new Date(y, m - 1, d, h, min);
  setSetting('morning_summary', '');
  await checkReminders(at(8, 0));
  assert.equal(sent(), 0);
  setSetting('morning_summary', '08:00');
  await checkReminders(at(7, 59));
  assert.equal(sent(), 0);
  await checkReminders(at(8, 0));
  await checkReminders(at(8, 1));
  assert.equal(sent(), 1);
});
