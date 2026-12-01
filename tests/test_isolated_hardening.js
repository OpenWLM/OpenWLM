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

/**
 * Tests ISOLÉS (serveur de test dédié + base temporaire — jamais la prod) pour les correctifs :
 *  - P1 push : un endpoint appartenant à un autre compte n'est pas réattribué (409) ;
 *  - P1 push : endpoint non-HTTPS/privé rejeté ;
 *  - P1 socket : manual_disconnect ferme réellement la socket ;
 *  - P2 keys : remplacement de clés exige la preuve du mot de passe.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.join(__dirname, '../server/index.js');
const JWT_SECRET = crypto.randomBytes(32).toString('hex');
const PWD = crypto.randomBytes(32).toString('hex');
const hashPwd = (hex, salt) => crypto.pbkdf2Sync(hex, salt, 210000, 64, 'sha512').toString('hex');

let serverProc;
let tmpDir;
let port;
let aliceId;
let bobId;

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
    await new Promise((r) => setTimeout(r, 150));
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

const connect = (token) => new Promise((resolve, reject) => {
  const s = ClientIO(`http://127.0.0.1:${port}`, { auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
  s.once('connect', () => resolve(s));
  s.once('connect_error', reject);
  setTimeout(() => reject(new Error('Timeout socket')), 3000);
});
const tok = (id, tv = 0) => jwt.sign({ id, tv }, JWT_SECRET, { expiresIn: '1h' });

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openwlm-iso-'));
  port = await getFreePort();
  serverProc = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: tmpDir,
    env: { ...process.env, PORT: String(port), JWT_SECRET, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await waitForPort(port);

  const db = new Database(path.join(tmpDir, 'messenger.db'));
  const salt = crypto.randomBytes(16).toString('hex');
  const insert = db.prepare("INSERT INTO users (username, nickname, status, password_hash, salt, token_version) VALUES (?, ?, 'online', ?, ?, 0)");
  aliceId = Number(insert.run('iso_alice', 'Alice', hashPwd(PWD, salt), salt).lastInsertRowid);
  bobId = Number(insert.run('iso_bob', 'Bob', hashPwd(PWD, salt), salt).lastInsertRowid);
  const contact = db.prepare('INSERT INTO contacts (user_id, contact_id, status, blocked) VALUES (?, ?, 1, 0)');
  contact.run(aliceId, bobId);
  contact.run(bobId, aliceId);
  db.close();
});

after(async () => {
  if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('P1 push : un endpoint d’un autre compte n’est pas réattribué (409)', async () => {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/iso-test-1';
  const a = await reqJson('/api/push/subscribe', 'POST', tok(aliceId), { subscription: { endpoint, keys: { p256dh: 'x', auth: 'y' } } });
  assert.equal(a.status, 200, 'A s’abonne');
  const b = await reqJson('/api/push/subscribe', 'POST', tok(bobId), { subscription: { endpoint, keys: { p256dh: 'x', auth: 'y' } } });
  assert.equal(b.status, 409, 'B ne peut pas réattribuer l’endpoint de A');
  // Le propriétaire peut renouveler
  const a2 = await reqJson('/api/push/subscribe', 'POST', tok(aliceId), { subscription: { endpoint, keys: { p256dh: 'x', auth: 'y' } } });
  assert.equal(a2.status, 200, 'A renouvelle son abonnement');
});

test('P1 push : endpoint non-HTTPS/privé rejeté', async () => {
  assert.equal((await reqJson('/api/push/subscribe', 'POST', tok(aliceId), { subscription: { endpoint: 'http://localhost:9/x' } })).status, 400);
  assert.equal((await reqJson('/api/push/subscribe', 'POST', tok(aliceId), { subscription: { endpoint: 'https://127.0.0.1/x' } })).status, 400);
});

test('P1 socket : manual_disconnect ferme réellement la socket', async () => {
  const s = await connect(tok(bobId));
  const disconnected = new Promise((resolve) => {
    s.once('disconnect', () => resolve(true));
    setTimeout(() => resolve(false), 2500);
  });
  s.emit('manual_disconnect');
  assert.equal(await disconnected, true, 'la socket doit être coupée par le serveur');
});

test('P2 keys : installation ET remplacement de clés exigent la preuve du mot de passe', async () => {
  const jwk = (n) => ({ kty: 'RSA', n: 'A'.repeat(342) + n, e: 'AQAB' });
  const vault = { encryptedKeyBase64: 'A'.repeat(512), ivBase64: 'A'.repeat(16) };
  const t = tok(aliceId);
  assert.equal((await reqJson('/api/user/keys', 'POST', t, { publicKey: jwk('a'), encryptedPrivateKey: vault })).status, 403, 'première installation sans mot de passe refusée');
  assert.equal((await reqJson('/api/user/keys', 'POST', t, { publicKey: jwk('a'), encryptedPrivateKey: vault, authKeyHex: PWD })).status, 200, 'première installation avec mot de passe');
  assert.equal((await reqJson('/api/user/keys', 'POST', t, { publicKey: jwk('b'), encryptedPrivateKey: vault })).status, 403, 'remplacement sans mot de passe refusé');
  assert.equal((await reqJson('/api/user/keys', 'POST', t, { publicKey: jwk('b'), encryptedPrivateKey: vault, authKeyHex: PWD })).status, 200, 'remplacement avec mot de passe accepté');
});

test('P2 jeux : game_restart suit le TYPE ENREGISTRÉ (pas le type client)', async () => {
  const s1 = await connect(tok(aliceId));
  const s2 = await connect(tok(bobId));
  try {
    s1.emit('game_invite', { target: bobId, gameType: 'checkers' });
    await new Promise((r) => setTimeout(r, 250));
    s2.emit('game_accept', { target: aliceId, gameType: 'checkers' });
    await new Promise((r) => setTimeout(r, 450));
    // game_restart avec un type MENSONGER (morpion) → la grille doit rester un plateau de dames (8×8)
    s1.emit('game_restart', { target: bobId, gameType: 'morpion' });
    await new Promise((r) => setTimeout(r, 300));
    const st = await new Promise((resolve) => {
      s1.once('game_resync_state', resolve);
      s1.emit('game_resync', { target: bobId });
      setTimeout(() => resolve(null), 800);
    });
    assert.ok(st && Array.isArray(st.board) && st.board.length === 8, 'la grille reste un plateau de dames (8×8)');
  } finally { s1.disconnect(); s2.disconnect(); }
});

test('P2 messages : message_delivered n’accuse pas un message inexistant', async () => {
  const a = await connect(tok(aliceId));
  const b = await connect(tok(bobId));
  try {
    await new Promise((r) => setTimeout(r, 150));
    a.statusUpdates = [];
    a.on('message_status_updated', (u) => a.statusUpdates.push(u));
    const ack = await new Promise((resolve) => a.emit('send_message', { senderId: aliceId, receiverId: bobId, text: 'hello', isPrivate: false }, resolve));
    assert.equal(ack?.success, true, 'message accepté');
    const realId = ack.id;

    b.emit('message_delivered', { messageId: 999999999, senderId: aliceId, isPrivate: false });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(a.statusUpdates.length, 0, 'aucun accusé pour un message inexistant');

    b.emit('message_delivered', { messageId: realId, senderId: aliceId, isPrivate: false });
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(a.statusUpdates.some((u) => u.messageId === realId), 'accusé du vrai message remonté');
  } finally { a.disconnect(); b.disconnect(); }
});

test('P2 messages : ids privés uniques (pas de collision Date.now)', async () => {
  const a = await connect(tok(aliceId));
  // Le destinataire doit être connecté : un message privé vers un contact hors ligne est
  // désormais refusé (RECIPIENT_OFFLINE_PRIVATE), cf. tests/test_private_mode_delivery.js.
  const b = await connect(tok(bobId));
  try {
    // Le mode privé est l'état persisté côté serveur (le flag isPrivate client est ignoré)
    a.emit('toggle_private_mode', { senderId: aliceId, receiverId: bobId, isPrivate: true });
    await new Promise((r) => setTimeout(r, 150));
    const ids = await Promise.all([
      new Promise((resolve) => a.emit('send_message', { senderId: aliceId, receiverId: bobId, text: 'p1', isPrivate: true }, resolve)),
      new Promise((resolve) => a.emit('send_message', { senderId: aliceId, receiverId: bobId, text: 'p2', isPrivate: true }, resolve))
    ]);
    assert.ok(ids[0]?.id && ids[1]?.id, 'acks privés avec id');
    assert.notEqual(ids[0].id, ids[1].id, 'les ids privés ne doivent pas entrer en collision');
    a.emit('toggle_private_mode', { senderId: aliceId, receiverId: bobId, isPrivate: false });
    await new Promise((r) => setTimeout(r, 100));
  } finally { a.disconnect(); b.disconnect(); }
});

test('P1 socket : un JWT expiré en cours de connexion est fermé par le balayage', { timeout: 90000 }, async () => {
  // Token valide au handshake mais qui expire ~2 s plus tard ; le balayage (60 s) doit fermer la socket.
  const shortToken = jwt.sign({ id: aliceId, tv: 0 }, JWT_SECRET, { expiresIn: '2s' });
  const s = await connect(shortToken);
  const disconnected = new Promise((resolve) => {
    s.once('disconnect', () => resolve(true));
    setTimeout(() => resolve(false), 75000);
  });
  assert.equal(await disconnected, true, 'la socket doit être fermée après expiration du JWT');
});

test('messages/clear : impossible d’effacer la conversation d’AUTRES utilisateurs (anti-IDOR)', async () => {
  const db = new Database(path.join(tmpDir, 'messenger.db'));
  try {
    // Utilisateur C + relation B<->C + un message B->C
    const salt = crypto.randomBytes(16).toString('hex');
    const carolId = Number(db.prepare("INSERT INTO users (username, nickname, status, password_hash, salt, token_version) VALUES ('iso_carol','Carol','online',?,?,0)").run(hashPwd(PWD, salt), salt).lastInsertRowid);
    db.prepare('INSERT OR IGNORE INTO contacts (user_id, contact_id, status, blocked) VALUES (?,?,1,0)').run(bobId, carolId);
    db.prepare('INSERT OR IGNORE INTO contacts (user_id, contact_id, status, blocked) VALUES (?,?,1,0)').run(carolId, bobId);
    const bcMsg = db.prepare("INSERT INTO messages (sender_id, receiver_id, text, timestamp) VALUES (?,?, 'secret B-C', ?)").run(bobId, carolId, new Date().toISOString());
    const bcId = Number(bcMsg.lastInsertRowid);

    // Alice (A) tente d'effacer la conversation de B et C, en mentant sur userId dans le corps
    // Carol n'a pas Alice dans ses contacts : refus (et rien n'est effacé)
    const res = await reqJson('/api/messages/clear', 'POST', tok(aliceId), { userId: bobId, contactId: carolId });
    assert.equal(res.status, 403);
    assert.equal(db.prepare('SELECT COUNT(*) as c FROM messages WHERE id = ?').get(bcId).c, 1, 'le message B↔C ne doit PAS être effacé par A');

    // Alice efface SA conversation avec Bob → A↔B part, B↔C reste
    const abMsg = db.prepare("INSERT INTO messages (sender_id, receiver_id, text, timestamp) VALUES (?,?, 'msg A-B', ?)").run(aliceId, bobId, new Date().toISOString());
    await reqJson('/api/messages/clear', 'POST', tok(aliceId), { contactId: bobId });
    assert.equal(db.prepare('SELECT COUNT(*) as c FROM messages WHERE id = ?').get(Number(abMsg.lastInsertRowid)).c, 0, 'la conversation A↔B doit être effacée');
    assert.equal(db.prepare('SELECT COUNT(*) as c FROM messages WHERE id = ?').get(bcId).c, 1, 'la conversation B↔C doit rester intacte');
  } finally { db.close(); }
});
