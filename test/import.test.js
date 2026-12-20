import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nicole-import-'));
process.env.TZ = 'Europe/Madrid';

const { buildInstructions, categoriesKey, parseResponse, extractJson } = await import('../public/js/import-format.js');
const tasks = await import('../src/tasks.js');

const categories = [
  { id: 1, name: 'Trabajo' },
  { id: 2, name: 'Deporte' },
  { id: 3, name: 'Ocio' },
];
const today = new Date(2026, 11, 21); // lunes

test('instrucciones permanentes: sin fecha fija, con categorías y dentro del límite de ChatGPT', () => {
  for (const mode of ['project', 'custom']) {
    const p = buildInstructions({ categories, mode });
    assert.ok(p.length <= 1500, `${mode}: ${p.length} caracteres`);
    assert.match(p, /Trabajo, Deporte, Ocio/);
    assert.doesNotMatch(p, /\d{4}-\d{2}-\d{2}/, 'no lleva una fecha fija que se quede vieja');
  }
  assert.match(buildInstructions({ categories, mode: 'custom' }), /empiece por "Tareas:"/);
  assert.equal(categoriesKey(categories), categoriesKey([...categories].reverse()));
  assert.notEqual(categoriesKey(categories), categoriesKey([...categories, { name: 'Casa' }]));
});

test('lee una respuesta típica de ChatGPT con texto alrededor', () => {
  const reply = `¡Claro! Te he organizado la semana así:

\`\`\`json
{
  "tareas": [
    { "titulo": "Terminar el informe", "categoría": "trabajo", "fecha": "2026-12-24", "hora": "10:00", "duracion_min": 120, "prioridad": "Alta", "repetir": null, "aviso_min": 30, "notas": "Para el cliente", "subtareas": ["Recopilar datos", "Redactar", "Revisar"] },
    { "titulo": "Gimnasio", "categoria": "Deporte", "fecha": "2026-12-21", "hora": "19:00", "prioridad": "media", "repetir": { "cada": "semana", "dias": ["lunes", "miércoles", "viernes"] }, "aviso_min": null, "subtareas": [] },
    { "titulo": "Llamar al dentista", "categoria": "Salud", "fecha": null, "hora": "11:00", "prioridad": "baja" },
  ]
}
\`\`\`

¿Quieres que ajuste algo?`;
  const out = parseResponse(reply, { categories, today });
  assert.equal(out.length, 3);
  const [informe, gym, dentista] = out.map((o) => o.task);
  assert.equal(informe.category_id, 1);
  assert.equal(informe.priority, 1);
  assert.equal(informe.due_time, '10:00');
  assert.equal(informe.duration_min, 120);
  assert.equal(informe.remind_min, 30);
  assert.deepEqual(informe.subtasks.map((s) => s.title), ['Recopilar datos', 'Redactar', 'Revisar']);
  assert.deepEqual(gym.recurrence, { freq: 'weekly', interval: 1, byweekday: [0, 2, 4] });
  assert.equal(gym.remind_min, null);
  assert.equal(dentista.due_date, null);
  assert.equal(dentista.due_time, null, 'sin fecha no hay hora');
  assert.equal(dentista.category_id, null);
  assert.equal(out[2].unknownCategory, 'Salud');
});

test('acepta comillas tipográficas, lista sin envoltorio y fechas dd/mm/aaaa', () => {
  const reply = '[{“titulo”: “Cine”, “categoria”: “ocio”, “fecha”: “26/12/2026”, “hora”: “21.30”}]';
  const [{ task }] = parseResponse(reply, { categories, today });
  assert.equal(task.due_date, '2026-12-26');
  assert.equal(task.due_time, '21:30');
  assert.equal(task.category_id, 3);
});

test('una repetición sin fecha empieza hoy', () => {
  const [{ task }] = parseResponse('{"tareas":[{"titulo":"Estirar","repetir":{"cada":"dia"}}]}', { categories, today });
  assert.equal(task.due_date, '2026-12-21');
  assert.equal(task.recurrence.freq, 'daily');
});

test('errores claros si no hay tareas', () => {
  assert.throws(() => extractJson('Hola, ¿en qué puedo ayudarte?'), /No encuentro las tareas/);
  assert.throws(() => parseResponse('{"tareas": []}', { categories, today }), /ninguna tarea/);
});

test('se guardan todas a la vez, o ninguna si alguna está mal', () => {
  const before = tasks.listTasks().length;
  assert.throws(() => tasks.createTasks([{ title: 'Bien' }, { title: '' }]), /Tarea 2/);
  assert.equal(tasks.listTasks().length, before);
  const parsed = parseResponse('{"tareas":[{"titulo":"A","fecha":"2026-12-22"},{"titulo":"B","repetir":{"cada":"semana","dias":["martes"]}}]}', { categories, today });
  const created = tasks.createTasks(parsed.map((p) => p.task));
  assert.equal(created.length, 2);
  assert.equal(tasks.listTasks().length, before + 2);
});
