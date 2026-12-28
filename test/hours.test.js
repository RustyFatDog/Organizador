import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, dayRows, lasts, minutesIn, trackRange } from '../public/js/hours.js';

const at = (from, to) => ({ from: from * 60, to: to * 60 });

test('huecos: se pliegan los de media hora o más y no los que tapa algo más largo', () => {
  const [a, b, c, d] = [at(9, 12), at(10, 11), at(12.25, 13), at(15, 16)];
  assert.deepEqual(dayRows([d, a, c, b]), [{ item: a }, { item: b }, { item: c }, { free: { from: 780, to: 900 } }, { item: d }]);
  assert.deepEqual(dayRows([]), []);
});

test('ahora: antes de lo siguiente, en lugar del hueco, y al final si ya no queda nada', () => {
  const [a, b] = [at(9, 10), at(14, 15)];
  assert.deepEqual(dayRows([a, b], 720), [{ item: a }, { now: 720, next: b }, { item: b }]);
  assert.deepEqual(dayRows([a, b], 480)[0], { now: 480, next: a });
  assert.deepEqual(dayRows([a, b], 570)[1], { now: 570, next: b }); // con «a» en marcha
  assert.deepEqual(dayRows([a, b], 1200).at(-1), { now: 1200, next: undefined });
});

test('la cinta va de 7 a 22 y se amplía si hay algo fuera', () => {
  assert.deepEqual(trackRange([]), { lo: 420, hi: 1320 });
  assert.deepEqual(trackRange([at(5.5, 6), at(22, 23.25)]), { lo: 300, hi: 1440 });
});

test('horas y duraciones en texto', () => {
  assert.deepEqual([clock(545), lasts(30), lasts(60), lasts(90), lasts(0)], ['9:05', '30 min', '1 h', '1 h 30 min', '0 min']);
});

test('lo que viene de ayer o sigue mañana se recorta al día', () => {
  assert.equal(minutesIn('2027-01-11', '2027-01-10T23:00'), 0);
  assert.equal(minutesIn('2027-01-11', '2027-01-12T01:00'), 1440);
  assert.equal(minutesIn('2027-01-11', '2027-01-11T10:30'), 630);
});
