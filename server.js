import express from 'express';
import os from 'node:os';
import path from 'node:path';
import { DB_PATH } from './src/db.js';
import { auth, initAuth, isLoggedIn, requireAuth } from './src/auth.js';
import { api } from './src/api.js';
import { push } from './src/push.js';
import { calendarsApi, startCalendarSync } from './src/calendars/sync.js';
import { startReminders } from './src/reminders.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const pub = path.join(import.meta.dirname, 'public');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal');

app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  next();
});

app.get('/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', auth);
app.use('/api/push', requireAuth, push);
app.use('/api/calendars', requireAuth, calendarsApi);
app.use('/api', requireAuth, api);

// Archivos públicos (pantalla de acceso, iconos, service worker); el resto de la app pide sesión.
const open = new Set(['/login.html', '/login.js', '/styles.css', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/manifest.webmanifest', '/sw.js']);
app.use((req, res, next) => {
  if (req.method !== 'GET' || open.has(req.path) || isLoggedIn(req)) return next();
  if (req.path === '/' || req.path.endsWith('.html')) return res.redirect('/login.html');
  res.status(401).end();
});
app.use('/vendor/fullcalendar', express.static(path.join(import.meta.dirname, 'node_modules', 'fullcalendar'), { maxAge: '7d' }));
app.use('/vendor/fullcalendar-core', express.static(path.join(import.meta.dirname, 'node_modules', '@fullcalendar', 'core'), { maxAge: '7d' }));
for (const font of ['bricolage-grotesque', 'figtree']) {
  app.use('/vendor/fonts', express.static(path.join(import.meta.dirname, 'node_modules', '@fontsource-variable', font, 'files'), { maxAge: '7d' }));
}
// no-cache: el navegador revalida (304) y siempre usa la última versión tras actualizar la app.
app.use(express.static(pub, { index: 'index.html', setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));

initAuth();

app.listen(PORT, HOST, () => {
  console.log('\n  Nicole Organizada en marcha');
  console.log(`  - Este equipo:  http://localhost:${PORT}`);
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`  - En tu red:    http://${a.address}:${PORT}`);
  }
  console.log(`  - Base de datos: ${DB_PATH}\n`);
  startReminders();
  startCalendarSync();
});
