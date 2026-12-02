// Garde-fou des tests « live » chargé ici aussi, pas seulement par `npm test` (--import) :
// lancé à la main, ce fichier s'arrête si le serveur sur :3001 n'est pas le serveur de test
// de ce checkout (la prod, par exemple)
import '../scripts/live_server_guard.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import { io as ClientIO } from 'socket.io-client';

/**
 * Durcissement — le serveur borne et valide la FORME du signal WebRTC relayé :
 * un signal trop volumineux ou de type invalide est rejeté (non relayé).
 *
 * Nécessite le serveur sur http://localhost:3001 (skip sinon).
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, '..');
const jwtSecretPath = path.join(PROJECT_ROOT, '.jwt_secret');
const JWT_SECRET = fs.existsSync(jwtSecretPath) ? fs.readFileSync(jwtSecretPath, 'utf8').trim() : null;
const db = new Database(path.join(PROJECT_ROOT, 'messenger.db'));

// Identifiants tirés à chaque lancement (plage réservée aux tests) : les plafonds d'appels par
// paire (3 / min) ne s'accumulent pas d'un lancement à l'autre sur le même serveur de test
const ID_BASE = 990000 + 2 * Math.floor(Math.random() * 4000);
const IDS = { a: ID_BASE, b: ID_BASE + 1 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const probe = () => new Promise((resolve) => {
  if (!JWT_SECRET) return resolve(false);
  const req = http.request({ hostname: 'localhost', port: 3001, path: '/api/push/status', method: 'GET' }, (res) => { res.resume(); resolve(res.statusCode === 200); });
  req.on('error', () => resolve(false));
  req.end();
});
const serverUp = await probe();

const tok = (id, username) => jwt.sign({ id, username, tv: 0 }, JWT_SECRET);
const connect = (token) => new Promise((resolve, reject) => {
  const s = ClientIO('http://localhost:3001', { auth: { token }, transports: ['websocket'] });
  s.once('connect', () => resolve(s));
  s.once('connect_error', reject);
  setTimeout(() => reject(new Error('Timeout socket')), 3000);
});
const onceOrNull = (socket, event, ms) => new Promise((resolve) => {
  const handler = (payload) => { socket.off(event, handler); resolve(payload); };
  socket.on(event, handler);
  setTimeout(() => { socket.off(event, handler); resolve(null); }, ms);
});

function cleanup() {
  try { db.prepare('DELETE FROM contacts WHERE user_id IN (?, ?) OR contact_id IN (?, ?)').run(IDS.a, IDS.b, IDS.a, IDS.b); } catch {}
  try { db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(IDS.a, IDS.b); } catch {}
}
function seed() {
  cleanup();
  const insertUser = db.prepare(`
    INSERT INTO users (id, username, password_hash, salt, nickname, psm, avatar, scene, status, token_version, global_private)
    VALUES (?, ?, 'hash', 'salt', ?, 'PSM', '/assets/usertiles/chess.png', '/assets/scenes/0006.png', 'online', 0, 0)
  `);
  insertUser.run(IDS.a, 'rtc_a', 'A');
  insertUser.run(IDS.b, 'rtc_b', 'B');
  db.prepare('INSERT INTO contacts (user_id, contact_id, status, blocked) VALUES (?, ?, 1, 0)').run(IDS.a, IDS.b);
  db.prepare('INSERT INTO contacts (user_id, contact_id, status, blocked) VALUES (?, ?, 1, 0)').run(IDS.b, IDS.a);
}

test('webrtc_signal/call_request : signal invalide ou trop gros rejeté, signal valide relayé', { skip: serverUp ? false : 'Serveur non démarré' }, async () => {
  seed();
  const s1 = await connect(tok(IDS.a, 'rtc_a'));
  const s2 = await connect(tok(IDS.b, 'rtc_b'));
  try {
    await wait(200);

    // 0) Signal valide mais AUCUN appel entre eux -> non relayé
    let p = onceOrNull(s2, 'webrtc_signal', 400);
    s1.emit('webrtc_signal', { target: IDS.b, signal: 'eyJ0eXBlIjoiaWNlLWNhbmRpZGF0ZSJ9' });
    assert.equal(await p, null, 'pas de relais de signal hors appel');

    // 1) call_request trop volumineux -> non relayé
    p = onceOrNull(s2, 'incoming_call', 400);
    s1.emit('call_request', { target: IDS.b, signal: 'y'.repeat(70000) });
    assert.equal(await p, null, 'un call_request hors borne ne doit pas être relayé');

    // 2) call_request valide -> relayé
    p = onceOrNull(s2, 'incoming_call', 700);
    s1.emit('call_request', { target: IDS.b, signal: 'eyJ0eXBlIjoib2ZmZXIifQ==' });
    const call = await p;
    assert.ok(call && call.caller === IDS.a, 'un call_request valide doit être relayé');

    // 3) Pendant la sonnerie : signal trop volumineux -> rejeté
    p = onceOrNull(s2, 'webrtc_signal', 400);
    s1.emit('webrtc_signal', { target: IDS.b, signal: 'x'.repeat(70000) });
    assert.equal(await p, null, 'un signal hors borne doit être rejeté');

    // 4) Pendant la sonnerie : signal valide (chaîne bornée) -> relayé
    p = onceOrNull(s2, 'webrtc_signal', 700);
    s1.emit('webrtc_signal', { target: IDS.b, signal: 'eyJ0eXBlIjoiaWNlLWNhbmRpZGF0ZSJ9' });
    const got = await p;
    assert.ok(got && got.signal, 'un signal valide doit être relayé');
    // Appel pris puis raccroché (une coupure pendant la sonnerie impose un délai avant de
    // rappeler, ce qui gênerait le test suivant)
    s2.emit('call_accept', { target: IDS.a });
    await wait(100);
    s1.emit('end_call', { target: IDS.b });
    await wait(100);
  } finally {
    s1.disconnect();
    s2.disconnect();
    cleanup();
  }
});

test('call_accept / call_reject : refusés sans appel réellement en attente (anti-DoS « occupé »)', { skip: serverUp ? false : 'Serveur non démarré' }, async () => {
  seed();
  const s1 = await connect(tok(IDS.a, 'rtc_a'));
  const s2 = await connect(tok(IDS.b, 'rtc_b'));
  try {
    await wait(150);

    // 1) B émet call_accept SANS que A l'ait appelé → rien n'est relayé à A
    let p = onceOrNull(s1, 'call_accepted', 600);
    s2.emit('call_accept', { target: IDS.a });
    assert.equal(await p, null, 'call_accept sans appel en attente ignoré');

    // ... et A n'est PAS marqué occupé : un appel B → A doit sonner normalement
    p = onceOrNull(s2, 'call_busy', 600);
    const ring = onceOrNull(s1, 'incoming_call', 600);
    s2.emit('call_request', { target: IDS.a, signal: 'eyJ0eXBlIjoib2ZmZXIifQ==' });
    assert.equal(await p, null, 'A ne doit pas être occupé');
    assert.ok(await ring, 'l\'appel B → A sonne');
    // B raccroche pendant la sonnerie → A ne peut plus accepter cet appel
    s2.emit('end_call', { target: IDS.a });
    await wait(150);
    p = onceOrNull(s2, 'call_accepted', 600);
    s1.emit('call_accept', { target: IDS.b });
    assert.equal(await p, null, 'appel annulé par l\'appelant : acceptation ignorée');

    // 2) call_reject sans appel en attente → non relayé
    p = onceOrNull(s1, 'call_rejected', 600);
    s2.emit('call_reject', { target: IDS.a });
    assert.equal(await p, null, 'call_reject sans appel en attente ignoré');

    // 3) Parcours nominal : A appelle, B accepte → relayé, puis l'appel est consommé
    const incoming = onceOrNull(s2, 'incoming_call', 1000);
    s1.emit('call_request', { target: IDS.b, signal: 'eyJ0eXBlIjoib2ZmZXIifQ==' });
    assert.ok(await incoming, 'appel A → B reçu');
    p = onceOrNull(s1, 'call_accepted', 1000);
    s2.emit('call_accept', { target: IDS.a });
    const accepted = await p;
    assert.ok(accepted && accepted.by === IDS.b, 'acceptation d\'un appel en attente relayée');

    p = onceOrNull(s1, 'call_accepted', 600);
    s2.emit('call_accept', { target: IDS.a });
    assert.equal(await p, null, 'un même appel ne peut pas être accepté deux fois');

    s1.emit('end_call', { target: IDS.b });
    await wait(150);
  } finally {
    s1.disconnect();
    s2.disconnect();
    cleanup();
  }
});
