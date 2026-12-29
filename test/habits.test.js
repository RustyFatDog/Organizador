import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nicole-habits-'));
process.env.TZ = 'Europe/Madrid';

const { db } = await import('../src/db.js');
const { deleteHabit, habitsWeek, markHabit, saveHabit, setEnergy } = await import('../src/habits.js');

const LUNES = '2026-12-28';

test('la semana suma marcas y metas, sin que pasarse en un hábito tape otro', () => {
  const [trabajo, deporte] = db.prepare('SELECT id FROM categories ORDER BY id').all();
  const leer = saveHabit(null, { name: 'Leer', category_id: trabajo.id, per_week: 1 });
  const mover = saveHabit(null, { name: 'Moverme', category_id: deporte.id, per_week: 4 });
  db.prepare("UPDATE habits SET created = '2026-12-30'").run();
  for (const d of ['2026-12-28', '2026-12-29', '2027-01-03']) markHabit(leer.id, d, true);
  markHabit(mover.id, '2026-12-28', true);
  markHabit(mover.id, '2026-12-28', true); // repetir la marca no suma dos veces
  markHabit(mover.id, '2027-01-04', true); // ya es otra semana

  const w = habitsWeek(LUNES);
  assert.deepEqual(w.habits[0].days, ['2026-12-28', '2026-12-29', '2027-01-03']);
  assert.deepEqual(w.total, { done: 2, target: 5 });
  assert.deepEqual(w.areas, [{ category_id: trabajo.id, done: 1, target: 1 }, { category_id: deporte.id, done: 1, target: 4 }]);
  assert.equal(habitsWeek('2026-12-21').habits.length, 0); // antes de crearlos

  markHabit(leer.id, '2026-12-28', false);
  assert.equal(habitsWeek(LUNES).habits[0].days.length, 2);
  db.prepare('DELETE FROM categories WHERE id = ?').run(deporte.id);
  assert.equal(habitsWeek(LUNES).areas[1].category_id, null);
  assert.equal(deleteHabit(leer.id), true);
  assert.equal(habitsWeek(LUNES).habits.length, 1);
});

test('energía: se cambia, se quita y rechaza valores raros', () => {
  setEnergy(LUNES, 4);
  setEnergy(LUNES, 3);
  assert.deepEqual(habitsWeek(LUNES).energy, { [LUNES]: 3 });
  setEnergy(LUNES, null);
  assert.deepEqual(habitsWeek(LUNES).energy, {});
  assert.throws(() => setEnergy(LUNES, 6));
  assert.throws(() => saveHabit(null, { name: 'X', per_week: 8 }));
  assert.equal(markHabit(9999, LUNES, true), false);
});
