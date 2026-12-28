// Color de la app, guardado en este dispositivo. Va en <head> sin `defer` para que no se vea el color anterior al abrir.
window.appTheme = {
  /** "#rrggbb"; el de fábrica es el --cover de styles.css. */
  get: () => (/^#[0-9a-f]{6}$/.test(localStorage.getItem('appColor')) ? localStorage.getItem('appColor') : '#9c3560'),
  set(color) {
    localStorage.setItem('appColor', color);
    this.apply();
  },
  apply() {
    document.documentElement.style.setProperty('--cover', this.get());
  },
};
window.appTheme.apply();

// Si la app no llega a arrancar, se dice en pantalla en vez de dejarla vacía. Aquí porque este archivo no depende de ningún otro.
window.showLoadError = (detail) => {
  const view = document.querySelector('#view');
  if (!view || view.childElementCount) return;
  const box = document.createElement('p');
  box.className = 'notice is-error';
  box.setAttribute('role', 'alert');
  const retry = document.createElement('button');
  retry.className = 'btn';
  retry.type = 'button';
  retry.textContent = 'Volver a cargar';
  retry.onclick = () => location.reload();
  box.append(`No se ha podido abrir la app. ${detail} `, retry);
  view.append(box);
};
window.addEventListener('error', (e) => window.showLoadError(e.message || `Falta ${e.target.src || e.target.href || 'un archivo'}`), true);
