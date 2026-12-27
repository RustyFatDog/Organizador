// Color de la app, guardado en este dispositivo. Va en <head> sin `defer` para que no se vea el color anterior al abrir.
window.appTheme = {
  get: () => localStorage.getItem('appColor') || '',
  /** color: "#rrggbb", o "" para el de fábrica (Chocolate, en styles.css). */
  set(color) {
    if (color) localStorage.setItem('appColor', color);
    else localStorage.removeItem('appColor');
    this.apply();
  },
  apply() {
    const root = document.documentElement;
    const color = /^#[0-9a-f]{6}$/.test(this.get()) ? this.get() : '';
    root.toggleAttribute('data-theme', Boolean(color));
    if (color) root.style.setProperty('--cover', color);
    else root.style.removeProperty('--cover');
    for (const meta of document.querySelectorAll('meta[name="theme-color"][media]')) meta.content = color || '#3b2821';
  },
};
window.appTheme.apply();
