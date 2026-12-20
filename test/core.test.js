import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nicole-test-'));
process.env.TZ = 'Europe/Madrid';

const { expandRecurrence, addDays, today } = await import('../src/dates.js');
const ical = await import('../src/calendars/ical.js');
const tasks = await import('../src/tasks.js');
const finance = await import('../src/finance.js');

test('repeticiones semanales en días concretos', () => {
  // 2026-12-21 es lunes
  const days = expandRecurrence('2026-12-21', { freq: 'weekly', interval: 1, byweekday: [0, 2, 4] }, '2026-12-21', '2027-01-03');
  assert.deepEqual(days, ['2026-12-21', '2026-12-23', '2026-12-25', '2026-12-28', '2026-12-30', '2027-01-01']);
});

test('repetición cada 2 semanas, hasta una fecha y desde lejos', () => {
  const days = expandRecurrence('2026-01-05', { freq: 'weekly', interval: 2, until: '2026-03-01' }, '2026-02-01', '2026-12-31');
  assert.deepEqual(days, ['2026-02-02', '2026-02-16']);
});

test('repetición mensual el día 31 cae en el último día del mes', () => {
  const days = expandRecurrence('2027-01-31', { freq: 'monthly', interval: 1 }, '2027-01-01', '2027-04-30');
  assert.deepEqual(days, ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
});

test('repetición diaria con count', () => {
  const days = expandRecurrence('2027-01-01', { freq: 'daily', interval: 1, count: 3 }, '2027-01-01', '2027-01-31');
  assert.deepEqual(days, ['2027-01-01', '2027-01-02', '2027-01-03']);
});

test('iCalendar: lee un evento con TZID y lo pasa a UTC', () => {
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:abc', 'SUMMARY:Cena\\, con amigos', 'DTSTART;TZID=Europe/Madrid:20270115T210000', 'DTEND;TZID=Europe/Madrid:20270115T230000', 'BEGIN:VALARM', 'TRIGGER:-PT15M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const [ev] = ical.parseEvents(ics);
  assert.equal(ev.summary, 'Cena, con amigos');
  const [inst] = ical.eventInstances([ev], '2027-01-01', '2027-01-31');
  assert.equal(inst.start, '2027-01-15T20:00:00.000Z'); // invierno: UTC+1
  assert.equal(inst.end, '2027-01-15T22:00:00.000Z');
  assert.equal(inst.recurring, false);
});

test('iCalendar: expande RRULE con EXDATE y repetición modificada', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:gym', 'SUMMARY:Gimnasio', 'DTSTART;TZID=Europe/Madrid:20270104T070000', 'DURATION:PT1H',
    'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6', 'EXDATE;TZID=Europe/Madrid:20270106T070000', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:gym', 'RECURRENCE-ID;TZID=Europe/Madrid:20270111T070000', 'SUMMARY:Gimnasio (tarde)', 'DTSTART;TZID=Europe/Madrid:20270111T190000', 'DTEND;TZID=Europe/Madrid:20270111T200000', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const inst = ical.eventInstances(ical.parseEvents(ics), '2027-01-01', '2027-01-31');
  const starts = inst.map((i) => i.start).sort();
  assert.deepEqual(starts, ['2027-01-04T06:00:00.000Z', '2027-01-11T18:00:00.000Z', '2027-01-13T06:00:00.000Z', '2027-01-18T06:00:00.000Z', '2027-01-20T06:00:00.000Z']);
  assert.ok(inst.every((i) => i.recurring));
  assert.equal(inst.find((i) => i.start.startsWith('2027-01-11')).title, 'Gimnasio (tarde)');
});

test('iCalendar: lo que escribimos se vuelve a leer igual', () => {
  const text = ical.buildICS({ uid: 'x@y', title: 'Correr; 5 km', allDay: false, start: '2027-06-01T07:30', end: '2027-06-01T08:15', rrule: 'FREQ=WEEKLY;BYDAY=TU', exdates: ['2027-06-08'], taskId: 7 });
  const [ev] = ical.parseEvents(text);
  assert.equal(ev.summary, 'Correr; 5 km');
  assert.equal(ev.taskId, '7');
  const inst = ical.eventInstances([ev], '2027-06-01', '2027-06-30');
  assert.deepEqual(inst.map((i) => i.start), ['2027-06-01T05:30:00.000Z', '2027-06-15T05:30:00.000Z', '2027-06-22T05:30:00.000Z', '2027-06-29T05:30:00.000Z']);
  const patched = ical.patchICS(text, { title: 'Correr 10 km' });
  assert.equal(ical.parseEvents(patched)[0].summary, 'Correr 10 km');
  assert.match(patched, /RRULE:FREQ=WEEKLY/);
});

test('tareas: repeticiones, hechas y saltadas', () => {
  const t = tasks.createTask({ title: 'Yoga', due_date: '2027-03-01', due_time: '08:00', recurrence: { freq: 'daily' }, category_id: 2 });
  tasks.setDone(t.id, '2027-03-02', true);
  tasks.skipOccurrence(t.id, '2027-03-03');
  const occ = tasks.occurrences('2027-03-01', '2027-03-04').filter((o) => o.task.id === t.id);
  assert.deepEqual(occ.map((o) => [o.date, o.done]), [['2027-03-01', false], ['2027-03-02', true], ['2027-03-04', false]]);
  assert.equal(occ[0].start, '2027-03-01T08:00');
  assert.equal(occ[0].end, '2027-03-01T09:00');
  assert.throws(() => tasks.createTask({ title: 'x', recurrence: { freq: 'daily' } }), /fecha/);
});

test('ahorro: saldos, traspasos y resumen del mes', () => {
  const [corriente, ahorro] = finance.listAccounts();
  const comida = finance.listFinCategories().find((c) => c.name === 'Comida');
  const nomina = finance.listFinCategories().find((c) => c.name === 'Nómina');
  const d = today();
  finance.createTransaction({ kind: 'income', amount: 200000, date: d, account_id: corriente.id, category_id: nomina.id });
  finance.createTransaction({ kind: 'expense', amount: 4550, date: d, account_id: corriente.id, category_id: comida.id, note: 'Súper' });
  finance.createTransaction({ kind: 'transfer', amount: 50000, date: d, account_id: corriente.id, to_account_id: ahorro.id });
  const acc = finance.listAccounts();
  assert.equal(acc.find((a) => a.id === corriente.id).balance, 200000 - 4550 - 50000);
  assert.equal(acc.find((a) => a.id === ahorro.id).balance, 50000);
  const s = finance.monthSummary(d.slice(0, 7));
  assert.equal(s.income, 200000);
  assert.equal(s.expense, 4550);
  assert.equal(s.saved, 195450);
  assert.throws(() => finance.createTransaction({ kind: 'expense', amount: 100, date: d, account_id: corriente.id, category_id: nomina.id }), /Categoría/);
});

test('ahorro: los fijos se apuntan una sola vez por mes', () => {
  const [corriente] = finance.listAccounts();
  const start = addDays(today(), -70).slice(0, 7);
  finance.saveRecurring(null, { name: 'Alquiler', kind: 'expense', amount: 75000, account_id: corriente.id, day: 1, start_month: start });
  finance.runRecurring();
  finance.runRecurring();
  const rec = finance.listRecurring().find((r) => r.name === 'Alquiler');
  const txs = finance.listTransactions({}).filter((t) => t.recurring_id === rec.id);
  const months = new Set(txs.map((t) => t.date.slice(0, 7)));
  assert.equal(txs.length, months.size);
  assert.ok(txs.length >= 3);
});
