import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Huella del contenido de una carpeta: cambia si cambia cualquier archivo. */
export function versionOf(dir) {
  const hash = crypto.createHash('sha256');
  for (const name of fs.readdirSync(dir, { recursive: true }).sort()) {
    const file = path.join(dir, name);
    if (fs.statSync(file).isFile()) hash.update(name).update(fs.readFileSync(file));
  }
  return hash.digest('hex').slice(0, 12);
}

/** Pone la huella en los enlaces de la página a los archivos de la app. */
export const withVersion = (html, version) =>
  html.replace(/(src|href)="\/(?=js\/|login\.js|styles\.css|icons\.svg)/g, `$1="/v/${version}/`);
