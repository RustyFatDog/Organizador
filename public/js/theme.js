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
