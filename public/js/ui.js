// Utilidades de interfaz: construcción de DOM sin innerHTML, diálogos, avisos y formatos.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) p.startsWith('--') ? el.style.setProperty(p, x) : (el.style[p] = x);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}

/** Icono de public/icons.svg. Decorativo: el texto o el aria-label van aparte. */
const ICONS = new URL('../icons.svg', import.meta.url).pathname; // junto a este archivo, con su misma huella
export const icon = (name) => svg('svg', { class: 'icon', 'aria-hidden': 'true' }, svg('use', { href: `${ICONS}#${name}` }));

export const $ = (sel, root = document) => root.querySelector(sel);

// ---------- API ----------

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path.startsWith('/') ? path : `/api/${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401) {
    location.href = '/login.html';
    throw new Error('Inicia sesión');
  }
  if (res.status === 204) return true; // borrado: attempt() distingue así el éxito del fallo
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

// ---------- avisos en pantalla ----------

export function toast(message, { error = false, action, onAction } = {}) {
  const box = $('#toasts');
  const el = h(
    'div',
    { class: `toast${error ? ' is-error' : ''}`, role: error ? 'alert' : 'status' },
    h('span', {}, message),
    action && h('button', { type: 'button', class: 'toast-action', onclick: () => (onAction?.(), el.remove()) }, action)
  );
  box.append(el);
  setTimeout(() => el.remove(), action ? 6000 : 3200);
}

export async function attempt(fn, okMessage) {
  try {
    const r = await fn();
    if (okMessage) toast(okMessage);
    return r;
  } catch (e) {
    toast(e.message, { error: true });
    return undefined;
  }
}

// ---------- hoja/diálogo modal ----------

export function sheet(title, content, { onClose, wide = false } = {}) {
  const dlg = h(
    'dialog',
    { class: `sheet${wide ? ' is-wide' : ''}`, 'aria-label': title },
    h('header', { class: 'sheet-head' }, h('h2', {}, title), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Cerrar', onclick: () => close() }, icon('close'))),
    h('div', { class: 'sheet-body' }, content)
  );
  const close = () => {
    dlg.close();
  };
  dlg.addEventListener('close', () => {
    dlg.remove();
    onClose?.();
  });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) close();
  });
  document.body.append(dlg);
  dlg.showModal();
  return { dialog: dlg, close };
}

export function confirmDialog(message, { ok = 'Borrar', danger = true } = {}) {
  return new Promise((resolve) => {
    let result = false;
    const { close } = sheet(
      'Confirmar',
      h(
        'div',
        { class: 'stack' },
        h('p', {}, message),
        h(
          'div',
          { class: 'row end' },
          h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Cancelar'),
          h('button', { type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => ((result = true), close()) }, ok)
        )
      ),
      { onClose: () => resolve(result) }
    );
  });
}

// ---------- formatos ----------

const eurFmt = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
export const eur = (cents) => eurFmt.format((cents ?? 0) / 100);
const eurInt = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
/** Sin céntimos, para los ejes de las gráficas. */
export const eurShort = (cents) => eurInt.format(cents / 100);

/** "12,50" | "12.50" | "1.234,56" → céntimos */
export function parseEuros(text) {
  let s = String(text ?? '').trim().replace(/\s|€/g, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

export const centsToInput = (c) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');

export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseYmd = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (s, n) => {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
export const mondayOf = (s) => addDays(s, -((parseYmd(s).getDay() + 6) % 7));
export const todayStr = () => ymd(new Date());
export const monthStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export const addMonths = (m, n) => {
  const [y, mo] = m.split('-').map(Number);
  return monthStr(new Date(y, mo - 1 + n, 1));
};

export function dayLabel(s, { long = false } = {}) {
  const t = todayStr();
  if (s === t) return 'Hoy';
  if (s === addDays(t, 1)) return 'Mañana';
  if (s === addDays(t, -1)) return 'Ayer';
  const opts = long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' };
  if (Math.abs(parseYmd(s) - Date.now()) > 180 * 86400000) opts.year = 'numeric'; // lejos de hoy, el año evita dudas
  const txt = parseYmd(s).toLocaleDateString('es-ES', opts);
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

export function monthLabel(m) {
  const [y, mo] = m.split('-').map(Number);
  const txt = new Date(y, mo - 1, 1).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

export const PRIORITIES = { 1: 'Alta', 2: 'Media', 3: 'Baja' };
export const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
export const WEEKDAYS_LONG = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

export function describeRule(rule) {
  if (!rule) return '';
  const n = rule.interval || 1;
  let s;
  if (rule.freq === 'daily') s = n === 1 ? 'Cada día' : `Cada ${n} días`;
  else if (rule.freq === 'weekly') {
    const days = (rule.byweekday ?? []).map((d) => WEEKDAYS_LONG[d]);
    s = (n === 1 ? 'Cada semana' : `Cada ${n} semanas`) + (days.length ? `: ${days.join(', ')}` : '');
  } else if (rule.freq === 'monthly') s = n === 1 ? 'Cada mes' : `Cada ${n} meses`;
  else s = n === 1 ? 'Cada año' : `Cada ${n} años`;
  if (rule.until) s += ` hasta el ${rule.until.split('-').reverse().join('/')}`;
  return s;
}

/** Campo de formulario con etiqueta. */
export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint && h('span', { class: 'field-hint' }, hint));
}

export function colorDot(color) {
  return h('span', { class: 'dot', style: { background: color }, 'aria-hidden': 'true' });
}

export const COLOR_CHOICES = ['#3b6fb6', '#2f9e6b', '#d4762c', '#d4487a', '#7a5cc4', '#2b9bb0', '#c2a12c', '#a86a3d', '#ec4647', '#7b8580'];

export function colorPicker(value, onChange) {
  const wrap = h('div', { class: 'color-picker', role: 'radiogroup', 'aria-label': 'Color' });
  const render = (current) => {
    wrap.replaceChildren(
      ...COLOR_CHOICES.map((c) =>
        h('button', {
          type: 'button',
          class: `swatch${c === current ? ' is-on' : ''}`,
          style: { background: c },
          role: 'radio',
          'aria-checked': String(c === current),
          'aria-label': c,
          onclick: () => {
            onChange(c);
            render(c);
          },
        })
      )
    );
  };
  render(value);
  return wrap;
}

/** Sustituye el contenido de root ignorando valores vacíos (false, null, '') y aplanando listas. */
export function mount(root, ...children) {
  root.replaceChildren();
  append(root, children);
}
