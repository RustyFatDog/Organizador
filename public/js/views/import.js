// Importar tareas organizadas por ChatGPT (copiar instrucciones → pegar respuesta → revisar → añadir).
import { h, mount, api, attempt, toast, field, dayLabel, describeRule, PRIORITIES } from '../ui.js';
import { state, emit, loadCategories } from '../state.js';
import { buildPrompt, parseResponse } from '../import-format.js';

const DRAFT_KEY = 'chatgpt-import-text';
let items = null; // [{ task, unknownCategory, include }]

async function copyPrompt(btn) {
  const text = buildPrompt({ categories: state.categories });
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = '✓ Copiadas';
    setTimeout(() => (btn.textContent = '📋 Copiar instrucciones'), 2500);
  } catch {
    // Sin portapapeles (p. ej. http): se muestran para copiarlas a mano.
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
    const date = h('input', { type: 'date', value: t.due_date ?? '', 'aria-label': 'Fecha', onchange: (e) => (t.due_date = e.target.value || null) });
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
          t.recurrence && h('span', {}, '↻ ', describeRule(t.recurrence)),
          t.remind_min !== null && h('span', {}, `🔔 ${t.remind_min} min antes`),
          t.subtasks.length > 0 && h('span', { title: t.subtasks.map((s) => s.title).join('\n') }, `☑ ${t.subtasks.length} pasos`),
          t.notes && h('span', {}, '📝 ', t.notes.slice(0, 60))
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
    h('button', { type: 'button', class: 'link', onclick: () => ((items = null), renderImport(root)) }, '← Volver a pegar'),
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

export async function renderImport(root) {
  if (items) return preview(root);

  const prompt = buildPrompt({ categories: state.categories });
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

  mount(
    root,
    h('a', { href: '#mas', class: 'link' }, '← Más'),
    h('p', { class: 'muted' }, 'Cuéntale tus tareas a ChatGPT (también vale la versión gratuita, escribiendo o por voz). Él las organiza y tú pegas aquí su respuesta.'),
    h(
      'section',
      { class: 'card pad stack' },
      h('h2', { class: 'card-title' }, '1. Copia las instrucciones'),
      h('p', { class: 'muted small' }, 'Le dicen a ChatGPT qué día es hoy, tus categorías y cómo debe contestar. Basta con pegarlas una vez al principio de cada chat.'),
      h(
        'div',
        { class: 'row wrap' },
        h('button', { type: 'button', class: 'btn primary', onclick: (e) => copyPrompt(e.currentTarget) }, '📋 Copiar instrucciones'),
        h('a', { class: 'btn', href: 'https://chatgpt.com/', target: '_blank', rel: 'noopener noreferrer' }, 'Abrir ChatGPT ↗')
      ),
      h('details', { id: 'prompt-text' }, h('summary', {}, 'Ver las instrucciones'), h('pre', { class: 'prompt-box' }, prompt))
    ),
    h(
      'section',
      { class: 'card pad stack' },
      h('h2', { class: 'card-title' }, '2. Cuéntale tus tareas'),
      h('p', { class: 'muted small' }, 'Pega las instrucciones en ChatGPT y, justo debajo, escribe o dicta lo que tienes pendiente. Por ejemplo: "Esta semana tengo que terminar el informe para el jueves, ir al gimnasio tres días, llamar al dentista y el sábado cine con Laura".')
    ),
    h(
      'section',
      { class: 'card pad stack' },
      h('h2', { class: 'card-title' }, '3. Pega su respuesta'),
      h('p', { class: 'muted small' }, 'En ChatGPT pulsa "Copiar" en el bloque de código (o copia la respuesta entera) y pégala aquí.'),
      navigator.clipboard?.readText &&
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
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
          '📥 Pegar del portapapeles'
        ),
      field('Respuesta de ChatGPT', pasted),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn primary', onclick: review }, 'Revisar tareas'))
    )
  );
}
