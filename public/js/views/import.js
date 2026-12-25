// Importar tareas organizadas por ChatGPT.
// Se configura ChatGPT una sola vez (Proyecto o Personalización) y después solo hay que pegar sus respuestas.
import { h, icon, mount, api, attempt, toast, field, dayLabel, describeRule, PRIORITIES } from '../ui.js';
import { state, emit, loadCategories } from '../state.js';
import { buildInstructions, categoriesKey, parseResponse } from '../import-format.js';

const DRAFT_KEY = 'chatgpt-import-text';
const SETUP_KEY = 'chatgpt-setup'; // { mode, key } guardado en este dispositivo
let items = null; // [{ task, unknownCategory, include }]
let reconfigure = false;

const getSetup = () => {
  try {
    return JSON.parse(localStorage.getItem(SETUP_KEY));
  } catch {
    return null;
  }
};

async function copyText(text, btn, label) {
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = '✓ Copiadas';
    setTimeout(() => (btn.textContent = label), 2500);
  } catch {
    // Sin portapapeles (p. ej. sin https): se muestran para copiarlas a mano.
    document.querySelector('#prompt-text').open = true;
    toast('Mantén pulsado el texto para copiarlo', { error: true });
  }
}

function preview(root) {
  const included = items.filter((i) => i.include);
  const row = (it) => {
    const t = it.task;
    const title = h('input', { type: 'text', value: t.title, maxlength: 200, 'aria-label': 'Título', oninput: (e) => (t.title = e.target.value) });
    const cat = h(
      'select',
      { 'aria-label': 'Categoría', onchange: (e) => ((t.category_id = e.target.value ? Number(e.target.value) : null), (it.unknownCategory = null), preview(root)) },
      h('option', { value: '' }, 'Sin categoría'),
      state.categories.map((c) => h('option', { value: c.id, selected: c.id === t.category_id }, c.name))
    );
    const date = h('date-es', { value: t.due_date ?? '', 'aria-label': 'Fecha', onchange: (e) => (t.due_date = e.target.value || null) });
    const time = h('input', { type: 'time', value: t.due_time ?? '', 'aria-label': 'Hora', onchange: (e) => (t.due_time = e.target.value || null) });
    const prio = h('select', { 'aria-label': 'Prioridad', onchange: (e) => (t.priority = Number(e.target.value)) }, [1, 2, 3].map((p) => h('option', { value: p, selected: p === t.priority }, PRIORITIES[p])));
    return h(
      'li',
      { class: `import-row${it.include ? '' : ' is-off'}` },
      h(
        'label',
        { class: 'check' },
        h('input', { type: 'checkbox', checked: it.include, onchange: (e) => ((it.include = e.target.checked), preview(root)) }),
        h('span', { class: 'sr-only' }, 'Incluir')
      ),
      h(
        'div',
        { class: 'stack-s grow' },
        title,
        h('div', { class: 'import-fields' }, cat, prio, date, time),
        h(
          'div',
          { class: 'task-meta' },
          t.due_date && h('span', {}, dayLabel(t.due_date)),
          t.recurrence && h('span', {}, icon('repeat'), describeRule(t.recurrence)),
          t.remind_min !== null && h('span', {}, icon('bell'), `${t.remind_min} min antes`),
          t.subtasks.length > 0 && h('span', { title: t.subtasks.map((s) => s.title).join('\n') }, icon('list'), `${t.subtasks.length} pasos`),
          t.notes && h('span', {}, icon('note'), t.notes.slice(0, 60))
        ),
        it.unknownCategory &&
          h(
            'p',
            { class: 'muted small' },
            `ChatGPT puso la categoría "${it.unknownCategory}". `,
            h(
              'button',
              {
                type: 'button',
                class: 'link',
                onclick: async () => {
                  const name = it.unknownCategory;
                  const r = await attempt(() => api('categories', { method: 'POST', body: { name, color: '#7a5cc4' } }));
                  if (!r) return;
                  await loadCategories();
                  for (const x of items) if (x.unknownCategory?.toLowerCase() === name.toLowerCase()) ((x.task.category_id = r.category.id), (x.unknownCategory = null));
                  preview(root);
                },
              },
              'Crearla'
            )
          )
      )
    );
  };

  mount(
    root,
    h('button', { type: 'button', class: 'link', onclick: () => ((items = null), renderImport(root)) }, icon('left'), 'Volver a pegar'),
    h('h2', { class: 'section-title' }, `Revisa las tareas (${included.length} de ${items.length})`),
    h('p', { class: 'muted small' }, 'Puedes cambiar lo que quieras o desmarcar las que no quieras añadir.'),
    h('ul', { class: 'list import-list' }, items.map(row)),
    h(
      'div',
      { class: 'row end sheet-actions' },
      h(
        'button',
        {
          type: 'button',
          class: 'btn primary',
          disabled: !included.length,
          onclick: async (e) => {
            e.target.disabled = true;
            const r = await attempt(() => api('tasks/bulk', { method: 'POST', body: { tasks: included.map((i) => i.task) } }));
            e.target.disabled = false;
            if (!r) return;
            sessionStorage.removeItem(DRAFT_KEY);
            items = null;
            emit('tasks');
            toast(`${r.tasks.length} ${r.tasks.length === 1 ? 'tarea añadida' : 'tareas añadidas'}`);
            location.hash = '#hoy';
          },
        },
        included.length === 1 ? 'Añadir 1 tarea' : `Añadir ${included.length} tareas`
      )
    )
  );
}

const STEPS = {
  project: {
    label: 'Proyecto',
    hint: 'Recomendado: solo afecta a los chats de ese proyecto.',
    steps: [
      'En ChatGPT, abre el menú lateral y pulsa "Nuevo proyecto". Llámalo "Nicole Organizada".',
      'Dentro del proyecto, abre "Instrucciones" (en el menú ⋯ del proyecto) y pega lo que acabas de copiar. Guarda.',
      'A partir de ahora, cada vez que quieras organizar tareas, abre un chat dentro de ese proyecto y cuéntaselas sin más.',
    ],
    usage: 'Abre ChatGPT, entra en el proyecto "Nicole Organizada" y cuéntale tus tareas como quieras, escribiendo o por voz.',
  },
  custom: {
    label: 'Personalización',
    hint: 'Si no tienes Proyectos: funciona en cualquier chat empezando el mensaje por "Tareas:".',
    steps: [
      'En ChatGPT, toca tu nombre o foto → "Personalización" (o "Personalizar ChatGPT").',
      'En "¿Qué características debería tener ChatGPT?" / "Instrucciones personalizadas", pega lo que acabas de copiar. Guarda.',
      'A partir de ahora, en cualquier chat, empieza tu mensaje por "Tareas:" y cuéntaselas.',
    ],
    usage: 'Abre ChatGPT y escribe o dicta un mensaje que empiece por "Tareas:", por ejemplo: "Tareas: el jueves entrego el informe, gimnasio 3 días…".',
  },
};

function setupCard(root, setup, categoriesChanged) {
  let mode = setup?.mode ?? 'project';
  const card = h('section', { class: 'card pad stack' });
  const render = () => {
    const s = STEPS[mode];
    const text = buildInstructions({ categories: state.categories, mode });
    const copyLabel = 'Copiar instrucciones';
    mount(card, 
      h('h2', { class: 'card-title' }, 'Configura ChatGPT (solo una vez)'),
      categoriesChanged && h('p', { class: 'notice' }, 'Has cambiado tus categorías: vuelve a copiar las instrucciones y sustitúyelas en ChatGPT para que las use.'),
      h('p', { class: 'muted small' }, 'Así ChatGPT recordará siempre cómo organizar tus tareas y no tendrás que pegarle nada más que lo que tienes pendiente. Vale la versión gratuita.'),
      h(
        'div',
        { class: 'segmented', role: 'radiogroup', 'aria-label': 'Dónde guardarlas en ChatGPT' },
        Object.entries(STEPS).map(([k, v]) => h('button', { type: 'button', class: `seg${k === mode ? ' is-on' : ''}`, role: 'radio', 'aria-checked': String(k === mode), onclick: () => ((mode = k), render()) }, v.label))
      ),
      h('p', { class: 'muted small' }, s.hint),
      h(
        'ol',
        { class: 'steps' },
        h('li', {}, h('button', { type: 'button', class: 'btn primary', onclick: (e) => copyText(text, e.currentTarget, copyLabel) }, copyLabel), ' ', h('a', { class: 'btn', href: 'https://chatgpt.com/', target: '_blank', rel: 'noopener noreferrer' }, 'Abrir ChatGPT ↗')),
        s.steps.map((t) => h('li', {}, t))
      ),
      h('details', { id: 'prompt-text' }, h('summary', {}, 'Ver las instrucciones'), h('pre', { class: 'prompt-box' }, text)),
      h(
        'div',
        { class: 'row end' },
        setup && h('button', { type: 'button', class: 'btn ghost', onclick: () => ((reconfigure = false), renderImport(root)) }, 'Cancelar'),
        h(
          'button',
          {
            type: 'button',
            class: 'btn primary',
            onclick: () => {
              localStorage.setItem(SETUP_KEY, JSON.stringify({ mode, key: categoriesKey(state.categories) }));
              reconfigure = false;
              toast('¡Listo! Ya solo tienes que contarle tus tareas a ChatGPT');
              renderImport(root);
            },
          },
          'Ya lo he configurado'
        )
      )
    );
  };
  render();
  return card;
}

export async function renderImport(root) {
  if (items) return preview(root);

  const setup = getSetup();
  const categoriesChanged = Boolean(setup && setup.key !== categoriesKey(state.categories));
  const configured = setup && !categoriesChanged && !reconfigure;

  const pasted = h('textarea', { rows: 8, placeholder: 'Pega aquí la respuesta de ChatGPT…', 'aria-label': 'Respuesta de ChatGPT', oninput: (e) => sessionStorage.setItem(DRAFT_KEY, e.target.value) }, sessionStorage.getItem(DRAFT_KEY) ?? '');
  const review = () => {
    try {
      items = parseResponse(pasted.value, { categories: state.categories }).map((x) => ({ ...x, include: true }));
      preview(root);
      window.scrollTo(0, 0);
    } catch (e) {
      toast(e.message, { error: true });
    }
  };

  const pasteCard = h(
    'section',
    { class: 'card pad stack' },
    h('h2', { class: 'card-title' }, configured ? '2. Pega su respuesta' : 'Después: pega su respuesta'),
    h('p', { class: 'muted small' }, 'En ChatGPT pulsa "Copiar" en el bloque de código (o copia la respuesta entera) y pégala aquí.'),
    navigator.clipboard?.readText &&
      h(
        'button',
        {
          type: 'button',
          class: 'btn primary',
          onclick: async () => {
            try {
              pasted.value = await navigator.clipboard.readText();
              sessionStorage.setItem(DRAFT_KEY, pasted.value);
              review();
            } catch {
              toast('No se pudo leer el portapapeles: mantén pulsado el cuadro y elige "Pegar"', { error: true });
            }
          },
        },
        'Pegar del portapapeles'
      ),
    field('Respuesta de ChatGPT', pasted),
    h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: review }, 'Revisar tareas'))
  );

  if (!configured) {
    mount(root, h('a', { href: '#mas', class: 'link' }, icon('left'), 'Más'), setupCard(root, setup, categoriesChanged), pasteCard);
    return;
  }

  mount(
    root,
    h('a', { href: '#mas', class: 'link' }, icon('left'), 'Más'),
    h(
      'section',
      { class: 'card pad stack' },
      h('h2', { class: 'card-title' }, '1. Cuéntale tus tareas a ChatGPT'),
      h('p', {}, STEPS[setup.mode].usage),
      h('div', { class: 'row' }, h('a', { class: 'btn primary', href: 'https://chatgpt.com/', target: '_blank', rel: 'noopener noreferrer' }, 'Abrir ChatGPT ↗'))
    ),
    pasteCard,
    h('p', { class: 'center' }, h('button', { type: 'button', class: 'link small', onclick: () => ((reconfigure = true), renderImport(root)) }, icon('settings'), 'Volver a configurar ChatGPT'))
  );
}
