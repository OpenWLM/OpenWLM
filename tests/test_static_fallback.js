// Garde-fou des tests « live » (cf. test_rtc_signal_validation.js)
import '../scripts/live_server_guard.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

/**
 * Écran blanc au retour dans l'app : un script d'un ancien build (supprimé au déploiement)
 * recevait la page HTML en 200, que le service worker gardait en cache sous le nom du script.
 * Fichier absent → 404 ; la page elle-même est toujours revalidée.
 *
 * Nécessite le serveur sur http://localhost:3001 avec un build (dist/) (skip sinon).
 */

const BASE = 'http://localhost:3001';
const probe = async () => {
  try { return (await fetch(`${BASE}/`)).headers.get('content-type')?.includes('text/html'); } catch { return false; }
};
const serverUp = await probe();

test('fichier absent : 404 et jamais la page ; page servie avec revalidation', { skip: serverUp ? false : 'Serveur (avec dist/) non démarré' }, async () => {
  for (const p of ['/assets/index-ancienBuild.js', '/assets/style-ancien.css', '/introuvable.png']) {
    const res = await fetch(BASE + p);
    assert.equal(res.status, 404, `${p} : 404 attendu`);
    assert.ok(!(res.headers.get('content-type') || '').includes('text/html'), `${p} : jamais la page HTML`);
  }
  for (const p of ['/', '/une/route/client']) {
    const res = await fetch(BASE + p);
    assert.equal(res.status, 200, `${p} : page servie`);
    assert.match(res.headers.get('cache-control') || '', /no-cache/, `${p} : revalidée à chaque chargement`);
  }
});
