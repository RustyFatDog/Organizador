// El Doge chibi que felicita al completar una tarea. Decorativo: el aviso «Hecha» ya lo dice en texto.
import { h, $ } from './ui.js';

const DOGE = new URL('../doge.svg', import.meta.url).pathname;
new Image().src = DOGE; // cargado de antemano para que salga al instante
const PHRASES = ['¡Enhorabuena!', '¡Muy bien!', '¡Una menos!', '¡Así se hace!', '¡Eres una máquina!'];

export function cheer() {
  $('.cheer')?.remove();
  const el = h('div', { class: 'cheer', 'aria-hidden': 'true' }, h('p', {}, PHRASES[Math.floor(Math.random() * PHRASES.length)]), h('img', { src: DOGE, alt: '', width: 180, height: 174 }));
  $('#toasts').append(el); // encima de los avisos, aunque se acumulen
  setTimeout(() => el.remove(), 2900);
}
