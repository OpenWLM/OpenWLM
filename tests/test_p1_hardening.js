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
import { io as ClientIO } from 'socket.io-client';
import { rateLimitKeyForIp } from '../server/clientIdentity.js';

/**
 * Durcissements « P1 » de la revue de sécurité (2026-12) :
 * - effacement de l'historique (des deux côtés) refusé à qui est bloqué ou retiré ;
 * - délai avant de rappeler quand l'appelant raccroche pendant la sonnerie, plafond d'appels
 *   par paire (boucle « appeler → raccrocher » qui faisait sonner un téléphone en continu) ;
 * - budget d'événements Socket.IO par utilisateur (flot d'événements refusés) ;
 * - compteur unique des preuves du mot de passe avec session ;
 * - limites par adresse : préfixe /64 pour une IPv6.
 * Serveur de test dédié + base temporaire (vraies valeurs, sans réglage de test).
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.join(__dirname, '../server/index.js');
const JWT_SECRET = crypto.randomBytes(32).toString('hex');
const PWD = crypto.randomBytes(32).toString('hex');
const hashPwd = (hex, salt) => crypto.pbkdf2Sync(hex, salt, 210000, 64, 'sha512').toString('hex');

let serverProc;
let tmpDir;
let port;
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
const reqJson = (apiPath, method, token, body) => new Promise((resolve) => {
  const postData = body !== undefined ? JSON.stringify(body) : '';
  const headers = {};
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(postData); }
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const req = http.request({ hostname: '127.0.0.1', port, path: apiPath, method, headers }, (res) => {
    let raw = '';
    res.on('data', (c) => { raw += c; });
    res.on('end', () => { let d; try { d = JSON.parse(raw); } catch { d = raw; } resolve({ status: res.statusCode, data: d }); });
  });
  req.on('error', () => resolve({ status: 0 }));
  if (postData) req.write(postData);
  req.end();
});
const tok = (id) => jwt.sign({ id, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
const connect = (id) => new Promise((resolve, reject) => {
  const s = ClientIO(`http://127.0.0.1:${port}`, { auth: { token: tok(id) }, transports: ['websocket'], forceNew: true, reconnection: false });
  s.once('connect', () => resolve(s));
  s.once('connect_error', reject);
  setTimeout(() => reject(new Error('Timeout socket')), 3000);
});
const withDb = (fn) => {
  const db = new Database(path.join(tmpDir, 'messenger.db'));
  try { return fn(db); } finally { db.close(); }
};
const onceOrNull = (s, ev, ms) => new Promise((resolve) => {
  const h = (payload) => { clearTimeout(t); resolve(payload ?? true); };
  const t = setTimeout(() => { s.off(ev, h); resolve(null); }, ms);
  s.once(ev, h);
});
const relate = (db, a, b, blocked = 0) => db.prepare('INSERT OR REPLACE INTO contacts (user_id, contact_id, status, blocked) VALUES (?, ?, 1, ?)').run(a, b, blocked);

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openwlm-p1-'));
  port = await getFreePort();
  serverProc = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: tmpDir,
    env: { ...process.env, PORT: String(port), JWT_SECRET, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await waitForPort(port);
  withDb((db) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const insert = db.prepare("INSERT INTO users (username, nickname, status, password_hash, salt, token_version) VALUES (?, ?, 'online', ?, ?, 0)");
    for (const name of ['victim', 'harasser', 'friend', 'caller', 'callee', 'flooder', 'bystander', 'prover']) {
      ids[name] = Number(insert.run(`p1_${name}`, name, hashPwd(PWD, salt), salt).lastInsertRowid);
    }
    relate(db, ids.victim, ids.friend); relate(db, ids.friend, ids.victim);
    relate(db, ids.caller, ids.callee); relate(db, ids.callee, ids.caller);
  });
});

after(async () => {
  if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
  await sleep(200);
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('rateLimitKeyForIp : une IPv6 compte pour son /64, une IPv4 pour elle-même', () => {
  assert.equal(rateLimitKeyForIp('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.equal(rateLimitKeyForIp('2001:db8:1:2:ffff:ffff:ffff:ffff'), '2001:db8:1:2::/64');
  assert.notEqual(rateLimitKeyForIp('2001:db8:1:3::1'), rateLimitKeyForIp('2001:db8:1:2::1'));
  assert.equal(rateLimitKeyForIp('203.0.113.7'), '203.0.113.7');
  assert.equal(rateLimitKeyForIp(null), null);
});

test('effacer l\'historique : refusé à qui est bloqué ou retiré, permis à celui qui bloque', async () => {
  const countBetween = (a, b) => withDb((db) => db.prepare('SELECT COUNT(*) AS c FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)').get(a, b, b, a).c);
  const addMsg = (a, b) => withDb((db) => db.prepare("INSERT INTO messages (sender_id, receiver_id, text, timestamp) VALUES (?, ?, 'x', ?)").run(a, b, new Date().toISOString()));

  // Le harceleur a la victime dans ses contacts, mais la victime l'a BLOQUÉ
  withDb((db) => { relate(db, ids.harasser, ids.victim); relate(db, ids.victim, ids.harasser, 1); });
  addMsg(ids.harasser, ids.victim); addMsg(ids.victim, ids.harasser);
  let r = await reqJson('/api/messages/clear', 'POST', tok(ids.harasser), { contactId: ids.victim });
  assert.equal(r.status, 403);
  assert.equal(countBetween(ids.harasser, ids.victim), 2, 'la conversation reste chez la victime');

  // Retiré des contacts de la victime : refusé aussi
  withDb((db) => db.prepare('DELETE FROM contacts WHERE user_id = ? AND contact_id = ?').run(ids.victim, ids.harasser));
  r = await reqJson('/api/messages/clear', 'POST', tok(ids.harasser), { contactId: ids.victim });
  assert.equal(r.status, 403);
  assert.equal(countBetween(ids.harasser, ids.victim), 2);

  // Celui qui bloque garde la main : la victime (qui a bloqué) peut effacer
  withDb((db) => { relate(db, ids.victim, ids.harasser, 1); });
  r = await reqJson('/api/messages/clear', 'POST', tok(ids.victim), { contactId: ids.harasser });
  assert.equal(r.status, 200);
  assert.equal(countBetween(ids.harasser, ids.victim), 0);

  // Entre contacts normaux : effacé des deux côtés, comme annoncé dans l'interface
  addMsg(ids.victim, ids.friend);
  r = await reqJson('/api/messages/clear', 'POST', tok(ids.friend), { contactId: ids.victim });
  assert.equal(r.status, 200);
  assert.equal(countBetween(ids.victim, ids.friend), 0);

  // Identifiant invalide
  assert.equal((await reqJson('/api/messages/clear', 'POST', tok(ids.friend), { contactId: 'abc' })).status, 400);
});

test('appel : raccrocher pendant la sonnerie impose un délai avant de rappeler ; 3 appels / min par contact', async () => {
  const a = await connect(ids.caller);
  const b = await connect(ids.callee);
  try {
    b.on('incoming_call', (_data, ack) => ack?.({ ok: true }));
    const call = () => a.emit('call_request', { target: ids.callee, signal: 'offre', audioOnly: true });

    // 1er appel : sonne, puis l'appelant raccroche pendant la sonnerie
    let ring = onceOrNull(a, 'call_ringing', 2000);
    call();
    assert.ok(await ring, 'le premier appel sonne');
    a.emit('end_call', { target: ids.callee });
    await sleep(150);

    // Rappel immédiat : « occupé », et rien ne sonne chez l'appelé
    const busy = onceOrNull(a, 'call_busy', 1500);
    const noRing = onceOrNull(b, 'incoming_call', 1500);
    call();
    assert.ok(await busy, 'rappel immédiat refusé (délai)');
    assert.equal(await noRing, null, 'le téléphone ne sonne pas une seconde fois');

    // Dans l'autre sens (appel pris puis raccroché : pas de délai), plafond par paire : 3 / min
    const callBack = () => b.emit('call_request', { target: ids.caller, signal: 'offre', audioOnly: true });
    a.on('incoming_call', (_data, ack) => ack?.({ ok: true }));
    for (let i = 0; i < 3; i++) {
      ring = onceOrNull(b, 'call_ringing', 2000);
      callBack();
      assert.ok(await ring, `appel ${i + 1} présenté`);
      a.emit('call_accept', { target: ids.callee });
      await sleep(100);
      b.emit('end_call', { target: ids.caller });
      await sleep(150);
    }
    const capped = onceOrNull(b, 'call_busy', 1500);
    callBack();
    assert.ok(await capped, '4e appel en moins d\'une minute : refusé');
  } finally { a.disconnect(); b.disconnect(); }
});

test('budget d\'événements : un flot d\'événements refusés ferme la connexion, sans gêner les autres', async () => {
  const flood = await connect(ids.flooder);
  const other = await connect(ids.bystander);
  try {
    const closed = onceOrNull(flood, 'disconnect', 5000);
    // Wizz vers un non-contact : refusés un par un ; 600 d'affilée dépassent le budget
    for (let i = 0; i < 600; i++) flood.emit('send_wizz', { senderId: ids.flooder, receiverId: ids.victim });
    assert.ok(await closed, 'connexion fermée après un flot d\'événements');
    // Le serveur répond toujours, et les autres connexions restent ouvertes
    assert.equal((await reqJson('/api/push/status', 'GET')).status, 200);
    assert.equal(other.connected, true);
  } finally { flood.disconnect(); other.disconnect(); }
});

test('preuves du mot de passe avec session : un seul compteur (coffre puis changement de mot de passe)', async () => {
  const t = tok(ids.prover);
  const bad = () => crypto.randomBytes(32).toString('hex');
  for (let i = 0; i < 10; i++) {
    const r = await reqJson('/api/user/vault', 'POST', t, { authKeyHex: bad() });
    assert.notEqual(r.status, 429, `essai ${i + 1} sur le coffre accepté`);
  }
  // 11e essai, sur une AUTRE route : déjà plafonné (auparavant, chaque route avait ses 10 essais)
  const r = await reqJson('/api/user/change-password', 'POST', t, { oldAuthKeyHex: bad(), newAuthKeyHex: bad() });
  assert.equal(r.status, 429);
});
