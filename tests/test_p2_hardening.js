import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import webpush from 'web-push';
import { io as ClientIO } from 'socket.io-client';
import { isPrivateIp, isAllowedPushEndpoint } from '../server/routes/push.js';
import { isValidAvatarPath, isValidScenePath } from '../server/middleware/auth.js';

/**
 * Durcissements P2 (serveur de test dédié + base temporaire, jamais la prod) :
 * - avatar / scène : uniquement les images intégrées (plus d'injection dans un `url(...)` CSS) ;
 * - requêtes API qui modifient : refusées depuis une autre origine ;
 * - abonnements Web Push : services Push connus uniquement, plages IP réservées refusées ;
 * - envoi de fichier : destinataire vérifié AVANT l'écriture sur le disque ;
 * - plafonds : connexions par compte, Push de message par contact, volume en mode privé.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.join(__dirname, '../server/index.js');
const UPLOADS_DIR = path.join(__dirname, '../uploads');
const JWT_SECRET = crypto.randomBytes(32).toString('hex');
const TEST_BYTE_BUDGET = 300 * 1024;

let serverProc;
let tmpDir;
let port;
let serverLog = '';
const ids = {};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getFreePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.listen(0, () => { const { port: p } = srv.address(); srv.close(() => resolve(p)); });
  srv.on('error', reject);
});
const waitForPort = async (p, timeoutMs = 15000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await new Promise((resolve) => {
      const s = net.connect(p, '127.0.0.1', () => { s.end(); resolve(true); });
      s.on('error', () => resolve(false));
    });
    if (ok) return;
    await sleep(150);
  }
  throw new Error(`Serveur non démarré sur le port ${p}`);
};
const request = (apiPath, method, token, body, extraHeaders = {}) => new Promise((resolve) => {
  const raw = body === undefined ? '' : (Buffer.isBuffer(body) ? body : JSON.stringify(body));
  const headers = { ...extraHeaders };
  if (body !== undefined && !Buffer.isBuffer(body)) headers['Content-Type'] = 'application/json';
  if (raw) headers['Content-Length'] = Buffer.byteLength(raw);
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const req = http.request({ hostname: '127.0.0.1', port, path: apiPath, method, headers }, (res) => {
    let out = '';
    res.on('data', (c) => { out += c; });
    res.on('end', () => { let d; try { d = JSON.parse(out); } catch { d = out; } resolve({ status: res.statusCode, data: d }); });
  });
  req.on('error', () => resolve({ status: 0 }));
  if (raw) req.write(raw);
  req.end();
});
const tok = (id) => jwt.sign({ id, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
const connect = (id) => new Promise((resolve, reject) => {
  const s = ClientIO(`http://127.0.0.1:${port}`, { auth: { token: tok(id) }, transports: ['websocket'], forceNew: true, reconnection: false });
  s.once('connect', () => resolve(s));
  s.once('connect_error', reject);
  setTimeout(() => reject(new Error('Timeout socket')), 3000);
});
const emitAck = (s, ev, payload, ms = 3000) => new Promise((resolve) => {
  const t = setTimeout(() => resolve(null), ms);
  s.emit(ev, payload, (res) => { clearTimeout(t); resolve(res); });
});
const withDb = (fn) => {
  const db = new Database(path.join(tmpDir, 'messenger.db'));
  try { return fn(db); } finally { db.close(); }
};
const multipart = (parts) => {
  const boundary = `p2${crypto.randomBytes(8).toString('hex')}`;
  const chunks = [];
  for (const p of parts) {
    if (p.file) {
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"; filename="x.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`));
      chunks.push(p.file, Buffer.from('\r\n'));
    } else {
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"\r\n\r\n${p.value}\r\n`));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
};
const uploadCount = () => fs.readdirSync(UPLOADS_DIR).filter((f) => f.startsWith('enc_')).length;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openwlm-p2-'));
  port = await getFreePort();
  const vapid = webpush.generateVAPIDKeys();
  serverProc = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: tmpDir,
    env: {
      ...process.env, PORT: String(port), JWT_SECRET, NODE_ENV: 'test',
      OPENWLM_TEST_MESSAGE_BYTES_MAX: String(TEST_BYTE_BUDGET),
      VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:test@openwlm.local'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProc.stdout.on('data', (c) => { serverLog += c; });
  serverProc.stderr.on('data', (c) => { serverLog += c; });
  await waitForPort(port);
  withDb((db) => {
    const insert = db.prepare("INSERT INTO users (username, nickname, status, password_hash, salt, token_version) VALUES (?, ?, 'online', 'h', 's', 0)");
    for (const name of ['alice', 'bob', 'stranger', 'many', 'pusher', 'phone', 'priv', 'privpeer']) {
      ids[name] = Number(insert.run(`p2_${name}`, name).lastInsertRowid);
    }
    const contact = db.prepare('INSERT INTO contacts (user_id, contact_id, status, blocked) VALUES (?, ?, 1, 0)');
    for (const [a, b] of [['alice', 'bob'], ['pusher', 'phone'], ['priv', 'privpeer']]) {
      contact.run(ids[a], ids[b]); contact.run(ids[b], ids[a]);
    }
    // Abonnement factice (adresse refusée) : chaque Push tenté laisse une trace dans le journal
    db.prepare('INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(ids.phone, 'https://127.0.0.1/push/phone', 'p256dh', 'auth', Date.now());
    db.prepare('UPDATE users SET global_private = 1 WHERE id = ?').run(ids.priv);
  });
});

after(async () => {
  if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
  await sleep(200);
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('avatar / scène : seules les images intégrées sont acceptées', async () => {
  assert.equal(isValidAvatarPath('/assets/usertiles/chess.png'), true);
  assert.equal(isValidScenePath('/assets/scenes/CarbonFiber.jpg'), true);
  for (const bad of ['/assets/x), url(https://evil.example/t', '/assets/scenes/a.png)', '/assets/scenes/../x.png', '/assets/usertiles/chess.png', 'https://evil.example/a.png', 42]) {
    assert.equal(isValidScenePath(bad), false, `scène refusée : ${bad}`);
  }
  assert.equal(isValidAvatarPath('/assets/scenes/0006.png'), false, 'une scène n\'est pas un avatar');

  const t = tok(ids.alice);
  const inj = await request('/api/user/update', 'POST', t, { scene: '/assets/scenes/0006.png), url(https://evil.example/track' });
  assert.equal(inj.status, 400);
  const inj2 = await request('/api/user/update', 'POST', t, { avatar: '/assets/x.png") ; background:url(//evil.example' });
  assert.equal(inj2.status, 400);
  const ok = await request('/api/user/update', 'POST', t, { scene: '/assets/scenes/0006.png', avatar: '/assets/usertiles/chess.png' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
});

test('API : requête qui modifie refusée depuis une autre origine', async () => {
  const t = tok(ids.alice);
  const body = { scene: '/assets/scenes/0006.png' };
  const evil = await request('/api/user/update', 'POST', t, body, { Origin: 'https://evil.example' });
  assert.equal(evil.status, 403);
  assert.equal(evil.data?.code, 'origin_rejected');
  const sibling = await request('/api/user/update', 'POST', t, body, { Origin: `http://127.0.0.1:${port + 1}` });
  assert.equal(sibling.status, 403, 'un autre port de la même machine est une autre origine');
  const crossNoOrigin = await request('/api/user/update', 'POST', t, body, { 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(crossNoOrigin.status, 403);

  const same = await request('/api/user/update', 'POST', t, body, { Origin: `http://127.0.0.1:${port}` });
  assert.equal(same.status, 200, 'la page servie par ce serveur');
  const native = await request('/api/user/update', 'POST', t, body);
  assert.equal(native.status, 200, 'sans Origin (app native, scripts)');
  const read = await request('/api/push/status', 'GET', null, undefined, { Origin: 'https://evil.example' });
  assert.equal(read.status, 200, 'les lectures ne sont pas concernées');
});

test('Web Push : services Push connus seulement, plages réservées refusées', async () => {
  for (const ip of ['10.0.0.1', '100.64.0.1', '169.254.169.254', '198.18.0.1', '::1', '::ffff:7f00:1', 'fd00::1', '64:ff9b::a00:1']) {
    assert.equal(isPrivateIp(ip), true, `réservée : ${ip}`);
  }
  for (const ip of ['8.8.8.8', '2607:f8b0:4004:800::200a']) assert.equal(isPrivateIp(ip), false, `publique : ${ip}`);
  for (const e of ['https://evil.example/push', 'https://fcm.googleapis.com.evil.example/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://user@fcm.googleapis.com/x']) {
    assert.equal(await isAllowedPushEndpoint(e), false, `refusé : ${e}`);
  }
  const r = await request('/api/push/subscribe', 'POST', tok(ids.alice), { subscription: { endpoint: 'https://evil.example/push', keys: { p256dh: 'k', auth: 'a' } } });
  assert.equal(r.status, 400);
});

test('envoi de fichier : destinataire vérifié AVANT l\'écriture sur le disque', async () => {
  const t = tok(ids.alice);
  const payload = crypto.randomBytes(2 * 1024 * 1024);
  const before = uploadCount();

  const stranger = multipart([{ name: 'receiverId', value: String(ids.stranger) }, { name: 'file', file: payload }]);
  const r1 = await request('/api/files/upload', 'POST', t, stranger.body, { 'Content-Type': stranger.contentType });
  assert.equal(r1.status, 403, JSON.stringify(r1.data));

  const noReceiver = multipart([{ name: 'file', file: payload }, { name: 'receiverId', value: String(ids.bob) }]);
  const r2 = await request('/api/files/upload', 'POST', t, noReceiver.body, { 'Content-Type': noReceiver.contentType });
  assert.equal(r2.status, 400, 'destinataire après le fichier : refusé');
  await sleep(200);
  assert.equal(uploadCount(), before, 'aucun fichier écrit pour un envoi refusé');

  const ok = multipart([{ name: 'receiverId', value: String(ids.bob) }, { name: 'originalName', value: 'a.bin' }, { name: 'file', file: crypto.randomBytes(1024) }]);
  const r3 = await request('/api/files/upload', 'POST', t, ok.body, { 'Content-Type': ok.contentType });
  assert.equal(r3.status, 200, JSON.stringify(r3.data));
  assert.equal(uploadCount(), before + 1);
});

test('connexions par compte : au-delà de 20, la plus ancienne est fermée', async () => {
  const sockets = [];
  try {
    for (let i = 0; i < 20; i++) sockets.push(await connect(ids.many));
    const first = sockets[0];
    const closed = new Promise((resolve) => first.once('disconnect', () => resolve(true)));
    sockets.push(await connect(ids.many));
    assert.equal(await Promise.race([closed, sleep(2000).then(() => false)]), true, 'la plus ancienne connexion est fermée');
    assert.ok(sockets[20].connected, 'la nouvelle connexion reste ouverte');
  } finally {
    sockets.forEach((s) => s.disconnect());
  }
});

test('Push de message : au plus 6 par minute vers un même contact (messages tous remis)', async () => {
  const s = await connect(ids.pusher);
  const phone = await connect(ids.phone);
  const pushTried = () => (serverLog.match(/Endpoint non autorisé ignoré/g) || []).length;
  try {
    let received = 0;
    phone.on('receive_message', () => { received++; });
    const before = pushTried();
    for (let i = 0; i < 10; i++) {
      const r = await emitAck(s, 'send_message', { senderId: ids.pusher, receiverId: ids.phone, text: `msg ${i}`, type: 'text' });
      assert.equal(r?.success, true, JSON.stringify(r));
    }
    await sleep(500);
    assert.equal(received, 10, 'tous les messages sont remis');
    assert.equal(pushTried() - before, 6, 'Push limités à 6');
  } finally {
    s.disconnect();
    phone.disconnect();
  }
});

test('mode privé : le budget de volume s\'applique aussi aux messages relayés', async () => {
  const s = await connect(ids.priv);
  const peer = await connect(ids.privpeer);
  try {
    const chunk = 'x'.repeat(60 * 1024);
    const results = [];
    for (let i = 0; i < 8; i++) {
      results.push(await emitAck(s, 'send_message', { senderId: ids.priv, receiverId: ids.privpeer, text: chunk, type: 'text' }));
    }
    assert.equal(results[0]?.isPrivate, true, 'conversation en mode privé');
    assert.ok(results.some((r) => r?.code === 'quota'), `budget atteint : ${JSON.stringify(results.map((r) => r?.code || r?.success))}`);
  } finally {
    s.disconnect();
    peer.disconnect();
  }
});
