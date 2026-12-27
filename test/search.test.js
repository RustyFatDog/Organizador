import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nicole-search-'));
process.env.TZ = 'Europe/Madrid';

const { db } = await import('../src/db.js');
const { addDays, today } = await import('../src/dates.js');
const tasks = await import('../src/tasks.js');
const finance = await import('../src/finance.js');
const { search } = await import('../src/search.js');

const titles = (g) => g.items.map((x) => x.title ?? x.note);

test('buscar tareas: sin tildes, por todas las palabras, notas y pasos; las hechas al final', () => {
  const hecha = tasks.createTask({ title: 'Médico antiguo', due_date: today() });
  tasks.setDone(hecha.id, today(), true);
  tasks.createTask({ title: 'Cita', notes: 'llamar al MÉDICO' });
  tasks.createTask({ title: 'Papeles', subtasks: [{ title: 'Informe médico' }] });
  assert.deepEqual(titles(search('medico').tasks).slice(-1), ['Médico antiguo']);
  assert.equal(search('medico').tasks.total, 3);
  assert.deepEqual(titles(search('medico informe').tasks), ['Papeles']);
  assert.equal(search('100%').tasks.total, 0);
  assert.equal(search('  ').tasks.total, 0);
});

test('buscar eventos: de una serie solo el próximo, y nada de calendarios ocultos', () => {
  db.exec(`INSERT INTO cal_accounts (id, provider, name, credentials) VALUES (1, 'google', 'x', '{}');
    INSERT INTO calendars (id, account_id, remote_id, name, visible) VALUES (1, 1, 'a', 'A', 1), (2, 1, 'b', 'Oculto', 0);`);
  const ins = db.prepare('INSERT INTO cal_events (calendar_id, remote_id, series_id, title, start, end, all_day) VALUES (?, ?, ?, ?, ?, ?, 1)');
  for (const n of [-7, 7, 14]) ins.run(1, `y${n}`, 'yoga', `Yoga ${n}`, addDays(today(), n), addDays(today(), n + 1));
  ins.run(1, 'viejo', null, 'Yoga viejo', addDays(today(), -3), addDays(today(), -2));
  ins.run(2, 'oculto', null, 'Yoga oculto', today(), addDays(today(), 1));
  assert.deepEqual(titles(search('yoga').events), ['Yoga 7', 'Yoga viejo']);
});

test('buscar movimientos: por nota o categoría, con tope de filas y total', () => {
  const comida = db.prepare("SELECT id FROM fin_categories WHERE name = 'Comida'").all();
  finance.createTransaction({ kind: 'expense', amount: 1000, account_id: 1, category_id: comida[0].id, note: 'Mercadona', date: today() });
  assert.deepEqual(titles(search('comida').transactions), ['Mercadona']);
  for (let i = 0; i < 60; i++) finance.createTransaction({ kind: 'expense', amount: 100, account_id: 1, note: 'Café', date: today() });
  const r = search('cafe').transactions;
  assert.equal(r.total, 60);
  assert.equal(r.items.length, 50);
});
