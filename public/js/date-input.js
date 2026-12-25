// Campos de fecha siempre en español (día/mes/año), sea cual sea el idioma del navegador.
//  <date-es value="2026-12-21">  → muestra 21/12/2026; .value devuelve AAAA-MM-DD ('' si está vacío)
//  <month-es value="2026-12" optional> → mes + año; .value devuelve AAAA-MM ('' si optional y vacío)
// Emiten 'change' como un <input> normal.

import { icon } from './ui.js';

const pad = (n) => String(n).padStart(2, '0');
const isIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const toText = (iso) => (isIso(iso) ? iso.split('-').reverse().join('/') : '');

/** "21/12/2026", "21-12-26", "21.12.2026" → "2026-12-21" (null si no es válida) */
export function parseDayFirst(text) {
  const m = /^\s*(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{2}|\d{4})\s*$/.exec(text);
  if (!m) return null;
  let [, d, mo, y] = m.map(Number);
  if (y < 100) y += 2000;
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

class DateEs extends HTMLElement {
  static observedAttributes = ['disabled'];

  constructor() {
    super();
    this._value = '';
    this.text = document.createElement('input');
    Object.assign(this.text, { type: 'text', inputMode: 'numeric', placeholder: 'dd/mm/aaaa', autocomplete: 'off', maxLength: 10 });
    this.native = document.createElement('input');
    this.native.type = 'date';
    this.native.tabIndex = -1;
    this.native.setAttribute('aria-hidden', 'true');
    this.btn = document.createElement('span');
    this.btn.className = 'date-es-btn';
    this.btn.append(icon('calendar'));
    this.btn.append(this.native);

    // Al escribir: añade las barras solas (2112 → 21/12/).
    this.text.addEventListener('input', (e) => {
      e.stopPropagation();
      if (e.inputType?.startsWith('delete')) return;
      if (/^\d{2}$|^\d{1,2}\/\d{2}$/.test(this.text.value)) this.text.value += '/';
    });
    this.text.addEventListener('change', (e) => {
      e.stopPropagation();
      this.commitText();
    });
    this.native.addEventListener('input', (e) => e.stopPropagation());
    this.native.addEventListener('change', (e) => {
      e.stopPropagation();
      this.set(this.native.value, true);
    });
    // En ordenador, abrir el calendario al pulsar el botón.
    this.native.addEventListener('click', () => {
      try {
        this.native.showPicker?.();
      } catch {
        /* algunos navegadores no lo permiten: el campo nativo ya está debajo del dedo */
      }
    });
  }

  connectedCallback() {
    if (!this.contains(this.text)) {
      this.classList.add('date-es');
      this.text.setAttribute('aria-label', this.getAttribute('aria-label') || 'Fecha (día/mes/año)');
      this.append(this.text, this.btn);
      this.set(this.getAttribute('value') || this._value, false);
      this.attributeChangedCallback();
    }
  }

  attributeChangedCallback() {
    const off = this.hasAttribute('disabled');
    this.text.disabled = off;
    this.native.disabled = off;
    this.classList.toggle('is-disabled', off);
  }

  commitText() {
    const raw = this.text.value.trim();
    if (!raw) return this.set('', true);
    const iso = parseDayFirst(raw);
    this.classList.toggle('is-invalid', !iso);
    if (iso) this.set(iso, true);
  }

  set(iso, notify) {
    const v = isIso(iso) ? iso : '';
    const changed = v !== this._value;
    this._value = v;
    this.text.value = toText(v);
    this.native.value = v;
    this.classList.remove('is-invalid');
    if (notify && changed) this.dispatchEvent(new Event('change', { bubbles: true }));
  }

  get value() {
    // Por si se ha escrito sin salir del campo.
    const iso = parseDayFirst(this.text.value);
    if (iso && iso !== this._value) this._value = iso;
    return this._value;
  }

  set value(v) {
    this.set(v, false);
  }

  get disabled() {
    return this.hasAttribute('disabled');
  }

  set disabled(v) {
    this.toggleAttribute('disabled', Boolean(v));
  }

  focus() {
    this.text.focus();
  }
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

class MonthEs extends HTMLElement {
  constructor() {
    super();
    this.month = document.createElement('select');
    this.year = document.createElement('select');
    for (const s of [this.month, this.year]) {
      s.addEventListener('change', (e) => {
        e.stopPropagation();
        if (s === this.month && this.month.value && !this.year.value) this.year.value = String(new Date().getFullYear());
        if (s === this.year && this.year.value && !this.month.value) this.month.value = '01';
        if (!this.month.value || !this.year.value) this.month.value = this.year.value = '';
        this.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
  }

  connectedCallback() {
    if (this.contains(this.month)) return;
    this.classList.add('month-es');
    const optional = this.hasAttribute('optional');
    const value = this.getAttribute('value') || '';
    const now = new Date().getFullYear();
    const [vy, vm] = value.split('-');
    if (optional) {
      this.month.append(new Option('—', ''));
      this.year.append(new Option('—', ''));
    }
    MESES.forEach((m, i) => this.month.append(new Option(m.charAt(0).toUpperCase() + m.slice(1), pad(i + 1))));
    const years = new Set([...Array.from({ length: 9 }, (_, i) => now - 3 + i), ...(vy ? [Number(vy)] : [])]);
    [...years].sort().forEach((y) => this.year.append(new Option(String(y), String(y))));
    this.month.setAttribute('aria-label', 'Mes');
    this.year.setAttribute('aria-label', 'Año');
    this.append(this.month, this.year);
    this.value = value || (optional ? '' : `${now}-${pad(new Date().getMonth() + 1)}`);
  }

  get value() {
    return this.month.value && this.year.value ? `${this.year.value}-${this.month.value}` : '';
  }

  set value(v) {
    const [y, m] = String(v || '').split('-');
    this.month.value = m || '';
    this.year.value = y || '';
  }
}

customElements.define('date-es', DateEs);
customElements.define('month-es', MonthEs);
