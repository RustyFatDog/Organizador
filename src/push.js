/**
 * Notificaciones Web Push sin dependencias externas (igual que en Hogar).
 *  - VAPID (RFC 8292): JWT ES256 firmado con una clave propia guardada en data/vapid.json.
 *  - Cifrado del contenido aes128gcm (RFC 8291 / RFC 8188).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { db, DATA_DIR } from './db.js';

const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');
const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:nicole@example.com';

function loadOrCreateVapid() {
  try {
    const saved = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
    return { publicKey: saved.publicKey, privateKey: crypto.createPrivateKey({ key: saved.privateJwk, format: 'jwk' }) };
  } catch {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    const raw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
    const saved = { publicKey: raw.toString('base64url'), privateJwk: privateKey.export({ format: 'jwk' }) };
    fs.writeFileSync(VAPID_FILE, JSON.stringify(saved, null, 2), { mode: 0o600 });
    return { publicKey: saved.publicKey, privateKey };
  }
}

const vapid = loadOrCreateVapid();

function vapidAuthHeader(endpoint) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ typ: 'JWT', alg: 'ES256' })}.${b64({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: SUBJECT,
  })}`;
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key: vapid.privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${sig.toString('base64url')}, k=${vapid.publicKey}`;
}

export function encryptPayload(payload, p256dh, authSecret) {
  const uaPublic = Buffer.from(p256dh, 'base64url');
  const auth = Buffer.from(authSecret, 'base64url');
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = crypto.randomBytes(16);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

const q = {
  all: db.prepare('SELECT * FROM push_subscriptions'),
  save: db.prepare(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES (?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`
  ),
  remove: db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?'),
};

export async function sendPush(sub, message) {
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: vapidAuthHeader(sub.endpoint),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(12 * 3600),
      Urgency: 'high',
    },
    body: encryptPayload(JSON.stringify(message), sub.p256dh, sub.auth),
  });
  if (res.status === 404 || res.status === 410) q.remove.run(sub.endpoint);
  else if (!res.ok) console.warn(`[push] ${res.status} ${await res.text().catch(() => '')}`.slice(0, 300));
  return res.status;
}

/** Envía un aviso a todos los dispositivos suscritos. */
export async function notifyAll(message) {
  const subs = q.all.all();
  await Promise.all(subs.map((s) => sendPush(s, message).catch((e) => console.warn('[push]', e.message))));
  return subs.length;
}

export const push = express.Router();
push.use(express.json({ limit: '10kb' }));

push.get('/key', (_req, res) => res.json({ publicKey: vapid.publicKey }));

push.post('/subscribe', (req, res) => {
  const { endpoint, keys } = req.body?.subscription ?? {};
  if (!endpoint || !/^https:\/\//.test(endpoint) || !keys?.p256dh || !keys?.auth) {
    return res.status(400).json({ error: 'Suscripción no válida' });
  }
  q.save.run(endpoint, keys.p256dh, keys.auth);
  res.json({ ok: true });
});

push.post('/unsubscribe', (req, res) => {
  if (req.body?.endpoint) q.remove.run(req.body.endpoint);
  res.json({ ok: true });
});

push.post('/test', async (req, res) => {
  const sub = q.all.all().find((s) => s.endpoint === req.body?.endpoint);
  if (!sub) return res.status(404).json({ error: 'Este dispositivo no está suscrito' });
  const status = await sendPush(sub, { title: 'Nicole Organizada', body: 'Los avisos funcionan 👍', tag: 'test', url: '/' });
  res.status(status < 300 ? 200 : 502).json({ status });
});
