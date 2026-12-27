import test from 'node:test';
import assert from 'node:assert/strict';
import { hourRows, minutesIn } from '../public/js/hours.js';

test('día vacío: una fila por hora de 8 a 21', () => {
  const rows = hourRows([]);
  assert.equal(rows.length, 14);
  assert.equal(rows[0].time, '8:00');
  assert.equal(rows.at(-1).time, '21:00');
});

test('duración, minutos y dos cosas a la misma hora', () => {
  const a = { from: 9 * 60 + 30, to: 11 * 60 + 30 };
  const b = { from: 14 * 60, to: 15 * 60 };
  const c = { from: 14 * 60, to: 14 * 60 + 15 };
  const rows = hourRows([b, a, c]);
  assert.deepEqual(rows.filter((r) => r.item).map((r) => r.time), ['9:30', '14:00', '14:00']);
  assert.equal(rows.find((r) => r.time === '10:00').during, a);
  assert.equal(rows.find((r) => r.time === '11:00').during, a);
  assert.equal(rows.find((r) => r.time === '12:00').during, undefined);
  assert.equal(rows.find((r) => r.time === '15:00').during, undefined);
});

test('se amplía con cosas de madrugada o de noche y no pasa de las 23', () => {
  const rows = hourRows([{ from: 6 * 60, to: 7 * 60 }, { from: 23 * 60, to: 1440 }]);
  assert.equal(rows[0].time, '6:00');
  assert.equal(rows.at(-1).time, '23:00');
});

test('lo que viene de ayer o sigue mañana se recorta al día', () => {
  assert.equal(minutesIn('2027-01-11', '2027-01-10T23:00'), 0);
  assert.equal(minutesIn('2027-01-11', '2027-01-12T01:00'), 1440);
  assert.equal(minutesIn('2027-01-11', '2027-01-11T10:30'), 630);
});
