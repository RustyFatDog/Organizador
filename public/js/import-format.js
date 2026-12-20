// Formato de intercambio con ChatGPT: las instrucciones que se copian y el lector de su respuesta.
// Sin DOM, para poder probarlo también en el servidor (npm test).

const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
const DIAS_TXT = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

export const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Texto que se pega en ChatGPT. */
export function buildPrompt({ categories, today = new Date() }) {
  const wd = DIAS_TXT[(today.getDay() + 6) % 7];
  const cats = categories.map((c) => c.name).join(', ') || 'Trabajo, Deporte, Ocio';
  return `Eres mi asistente para organizar tareas. Hoy es ${wd} ${ymd(today)}.

Te voy a contar las tareas que tengo. Organízalas: reparte las de esta semana en días y horas razonables, pon prioridad, divide en pasos (subtareas) las que sean grandes y detecta las que se repiten.

Contesta SIEMPRE con un resumen breve en una frase y después UN ÚNICO bloque de código json con este formato exacto (sin comentarios):

\`\`\`json
{
  "tareas": [
    {
      "titulo": "Ir al gimnasio",
      "categoria": "Deporte",
      "fecha": "2026-12-21",
      "hora": "19:00",
      "duracion_min": 60,
      "prioridad": "media",
      "repetir": { "cada": "semana", "dias": ["lunes", "miércoles", "viernes"] },
      "aviso_min": 30,
      "notas": "",
      "subtareas": []
    }
  ]
}
\`\`\`

Reglas:
- "categoria": una de estas: ${cats}.
- "fecha": AAAA-MM-DD, o null si no tiene fecha. "hora": HH:MM en 24 h, o null si es para todo el día.
- "prioridad": "alta", "media" o "baja".
- "repetir": null si no se repite; si se repite, "cada" es "dia", "semana", "mes" o "año", y opcionalmente "intervalo" (número), "dias" (para semanas) y "hasta" (AAAA-MM-DD). Si se repite, "fecha" es el primer día.
- "aviso_min": minutos de antelación del aviso al móvil, o null si no hace falta.
- "subtareas": lista de textos cortos.
- Si te pido cambios o añado más tareas, vuelve a darme el bloque json solo con las tareas nuevas o cambiadas.

Mis tareas son:
`;
}

/** Busca el JSON dentro de la respuesta de ChatGPT (con o sin bloque de código). */
export function extractJson(text) {
  let s = String(text ?? '')
    .replace(/[\u201c\u201d\u201e]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u00a0/g, ' ');
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fence) s = fence[1];
  const starts = [s.indexOf('{'), s.indexOf('[')].filter((i) => i >= 0);
  if (!starts.length) throw new Error('No encuentro las tareas en el texto pegado. Copia la respuesta completa de ChatGPT (el bloque de código).');
  const start = Math.min(...starts);
  const end = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  s = s.slice(start, end + 1);
  try {
    return JSON.parse(s);
  } catch {
    // Arreglos típicos: comas finales y comentarios.
    const fixed = s.replace(/\/\/[^\n"]*$/gm, '').replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(fixed);
    } catch {
      throw new Error('El texto pegado no tiene el formato esperado. Pídele a ChatGPT: "dame solo el bloque json".');
    }
  }
}

function pick(o, ...keys) {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== '') return o[k];
  return undefined;
}

function cleanDate(v) {
  if (!v) return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return null;
}

function cleanTime(v) {
  if (!v) return null;
  const m = /^(\d{1,2})[:.h](\d{2})/.exec(String(v).trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return `${pad(m[1])}:${m[2]}`;
}

function cleanPriority(v) {
  const p = norm(v);
  if (['alta', 'high', '1', 'urgente'].includes(p)) return 1;
  if (['baja', 'low', '3'].includes(p)) return 3;
  return 2;
}

function cleanRule(r) {
  if (!r || typeof r !== 'object') {
    if (typeof r === 'string' && r) r = { cada: r };
    else return null;
  }
  const cada = norm(pick(r, 'cada', 'freq', 'frecuencia'));
  const freq =
    { dia: 'daily', diario: 'daily', daily: 'daily', semana: 'weekly', semanal: 'weekly', weekly: 'weekly', mes: 'monthly', mensual: 'monthly', monthly: 'monthly', ano: 'yearly', anual: 'yearly', yearly: 'yearly' }[cada] ??
    null;
  if (!freq) return null;
  const rule = { freq, interval: Math.max(1, Number.parseInt(pick(r, 'intervalo', 'interval'), 10) || 1) };
  const dias = pick(r, 'dias', 'días', 'byweekday');
  if (freq === 'weekly' && Array.isArray(dias)) {
    const idx = dias.map((d) => (typeof d === 'number' ? d : DIAS.indexOf(norm(d)))).filter((d) => d >= 0 && d <= 6);
    if (idx.length) rule.byweekday = [...new Set(idx)].sort();
  }
  const hasta = cleanDate(pick(r, 'hasta', 'until'));
  if (hasta) rule.until = hasta;
  return rule;
}

/** Categoría por nombre (sin tildes ni mayúsculas); null si no existe. */
export function matchCategory(name, categories) {
  const n = norm(name);
  if (!n) return null;
  return categories.find((c) => norm(c.name) === n) ?? categories.find((c) => norm(c.name).startsWith(n) || n.startsWith(norm(c.name))) ?? null;
}

/**
 * Respuesta de ChatGPT → tareas en el formato de la app.
 * Devuelve [{ task, unknownCategory }] (unknownCategory: nombre que no coincide con ninguna categoría).
 */
export function parseResponse(text, { categories, today = new Date() }) {
  const data = extractJson(text);
  const list = Array.isArray(data) ? data : pick(data, 'tareas', 'tasks', 'Tareas');
  if (!Array.isArray(list) || !list.length) throw new Error('La respuesta no contiene ninguna tarea.');
  return list.slice(0, 100).map((t) => {
    const title = String(pick(t, 'titulo', 'título', 'title', 'nombre') ?? '').trim().slice(0, 200);
    const catName = pick(t, 'categoria', 'categoría', 'category');
    const cat = matchCategory(catName, categories);
    const rule = cleanRule(pick(t, 'repetir', 'repeticion', 'repetición', 'recurrence'));
    let due = cleanDate(pick(t, 'fecha', 'date', 'due_date'));
    if (rule && !due) due = ymd(today);
    const time = due ? cleanTime(pick(t, 'hora', 'time', 'due_time')) : null;
    const aviso = pick(t, 'aviso_min', 'aviso', 'remind_min');
    const subs = pick(t, 'subtareas', 'subtasks', 'pasos');
    return {
      unknownCategory: catName && !cat ? String(catName) : null,
      task: {
        title: title || '(sin título)',
        notes: String(pick(t, 'notas', 'notes', 'descripcion', 'descripción') ?? '').slice(0, 5000),
        category_id: cat?.id ?? null,
        priority: cleanPriority(pick(t, 'prioridad', 'priority')),
        due_date: due,
        due_time: time,
        duration_min: Math.min(1440, Math.max(5, Number.parseInt(pick(t, 'duracion_min', 'duración_min', 'duracion', 'duration_min'), 10) || 60)),
        recurrence: rule,
        remind_min: due && aviso !== undefined && aviso !== null && Number.isFinite(Number(aviso)) ? Math.max(0, Math.round(Number(aviso))) : null,
        subtasks: Array.isArray(subs) ? subs.map((s) => ({ title: String(typeof s === 'object' ? pick(s, 'titulo', 'título', 'title') ?? '' : s).trim(), done: false })).filter((s) => s.title) : [],
        status: 'todo',
      },
    };
  });
}
