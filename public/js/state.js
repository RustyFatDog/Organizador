// Datos compartidos entre vistas y avisos de cambios en tiempo real.
import { api } from './ui.js';

export const state = {
  categories: [],
  catById: new Map(),
};

const listeners = new Set();

/** fn(area) se llama cuando cambian datos ('tasks' | 'finance' | 'calendar' | 'habits'). */
export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(area) {
  if (area === 'tasks') loadCategories().catch(() => {});
  for (const fn of listeners) fn(area);
}

export async function loadCategories() {
  const { categories } = await api('categories');
  state.categories = categories;
  state.catById = new Map(categories.map((c) => [c.id, c]));
  return categories;
}

export const catColor = (id) => state.catById.get(id)?.color ?? '#9aa3a0';
export const catName = (id) => state.catById.get(id)?.name ?? 'Sin categoría';

// Server-Sent Events: otro dispositivo o una sincronización cambió algo.
let timer = null;
const pending = new Set();
export function connectLive() {
  const es = new EventSource('/api/events');
  es.addEventListener('change', (e) => {
    pending.add(e.data);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const areas = [...pending];
      pending.clear();
      areas.forEach(emit);
    }, 300);
  });
}
