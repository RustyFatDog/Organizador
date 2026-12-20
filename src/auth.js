/**
 * Acceso con contraseña (una sola usuaria).
 *  - La primera vez se crea la contraseña con un código de un solo uso que sale en el registro del
 *    servidor (así nadie más puede "reclamar" la app si está publicada en internet), o con APP_PASSWORD.
 *  - Sesiones en cookie HttpOnly; en la base de datos solo se guarda su huella (SHA-256).
 */
import crypto from 'node:crypto';
import express from 'express';
import { db, getSetting, setSetting } from './db.js';

const COOKIE = 'nicole_session';
const SESSION_DAYS = 90;
const MAX_FAILS = 5;
const FAIL_WINDOW_MS = 15 * 60 * 1000;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  const [, saltB64, hashB64] = String(stored).split('$');
  if (!saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const got = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, got);
}

// ---------- configuración inicial ----------

let setupCode = null;

export function initAuth() {
  if (getSetting('password_hash')) return;
  if (process.env.APP_PASSWORD) {
    setSetting('password_hash', hashPassword(process.env.APP_PASSWORD));
    console.log('  Contraseña creada a partir de APP_PASSWORD.');
    return;
  }
  setupCode = crypto.randomInt(100000, 1000000).toString();
  console.log('\n  ┌────────────────────────────────────────────────────────┐');
  console.log(`  │  Primera vez: código para crear la contraseña: ${setupCode}  │`);
  console.log('  └────────────────────────────────────────────────────────┘');
}

// ---------- sesiones ----------

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createSession(req, res) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
  db.prepare('INSERT INTO sessions (token_hash, expires_at, user_agent) VALUES (?, ?, ?)').run(
    sha256(token),
    expires.toISOString(),
    String(req.get('user-agent') || '').slice(0, 200)
  );
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    expires,
    path: '/',
  });
}

function currentSession(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token));
  if (!row) return null;
  if (row.expires_at < new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash);
    return null;
  }
  return row;
}

export function isLoggedIn(req) {
  return Boolean(currentSession(req));
}

// ---------- límite de intentos ----------

const fails = new Map(); // ip -> [timestamps]

function tooManyFails(ip) {
  const now = Date.now();
  const list = (fails.get(ip) || []).filter((t) => now - t < FAIL_WINDOW_MS);
  fails.set(ip, list);
  return list.length >= MAX_FAILS;
}

function noteFail(ip) {
  fails.set(ip, [...(fails.get(ip) || []), Date.now()]);
}

// ---------- rutas ----------

export const auth = express.Router();
auth.use(express.json({ limit: '5kb' }));

auth.get('/status', (req, res) => {
  res.json({ loggedIn: isLoggedIn(req), needsSetup: !getSetting('password_hash') });
});

auth.post('/setup', (req, res) => {
  if (getSetting('password_hash')) return res.status(409).json({ error: 'La contraseña ya está creada' });
  const { code, password } = req.body ?? {};
  if (tooManyFails(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
  if (!setupCode || String(code).trim() !== setupCode) {
    noteFail(req.ip);
    return res.status(403).json({ error: 'Código incorrecto. Míralo en el registro del servidor.' });
  }
  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
  }
  setSetting('password_hash', hashPassword(password));
  setupCode = null;
  createSession(req, res);
  res.json({ ok: true });
});

auth.post('/login', async (req, res) => {
  const stored = getSetting('password_hash');
  if (!stored) return res.status(409).json({ error: 'Primero hay que crear la contraseña' });
  if (tooManyFails(req.ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
  const ok = typeof req.body?.password === 'string' && verifyPassword(req.body.password, stored);
  if (!ok) {
    noteFail(req.ip);
    await new Promise((r) => setTimeout(r, 600));
    return res.status(401).json({ error: 'Contraseña incorrecta' });
  }
  fails.delete(req.ip);
  createSession(req, res);
  res.json({ ok: true });
});

auth.post('/logout', (req, res) => {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

auth.post('/password', (req, res) => {
  if (!isLoggedIn(req)) return res.status(401).json({ error: 'Inicia sesión' });
  const { current, password } = req.body ?? {};
  if (!verifyPassword(String(current ?? ''), getSetting('password_hash'))) {
    return res.status(403).json({ error: 'La contraseña actual no es correcta' });
  }
  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
  }
  setSetting('password_hash', hashPassword(password));
  // Cierra el resto de sesiones.
  db.prepare('DELETE FROM sessions').run();
  createSession(req, res);
  res.json({ ok: true });
});

function publicHost() {
  try {
    return process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).host : null;
  } catch {
    return null;
  }
}

/** Middleware: exige sesión y bloquea peticiones de otros orígenes que cambien datos. */
export function requireAuth(req, res, next) {
  if (!isLoggedIn(req)) return res.status(401).json({ error: 'Inicia sesión' });
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.get('origin');
    const allowed = [req.get('host'), req.get('x-forwarded-host'), publicHost()].filter(Boolean);
    if (origin && !allowed.includes(new URL(origin).host)) {
      return res.status(403).json({ error: 'Origen no permitido' });
    }
  }
  next();
}

// Limpieza de sesiones caducadas.
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString()), 3600000).unref();
