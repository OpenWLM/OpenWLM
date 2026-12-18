import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parsePublicKeyJwk } from '../src/utils/vaultAccess.ts';

/**
 * Clé publique du profil (`user.public_key`) : chaîne JSON (réponse du serveur) ou objet JWK.
 * Après une première connexion qui génère les clés, le verrouillage par l'appareil relisait
 * `user.public_key` avec JSON.parse et échouait si c'était déjà un objet.
 */

const jwk = { kty: 'RSA', n: 'abc', e: 'AQAB', alg: 'RSA-OAEP-256', ext: true, key_ops: ['encrypt'] };

test('parsePublicKeyJwk : chaîne JSON ou objet → JWK', () => {
  assert.deepEqual(parsePublicKeyJwk(JSON.stringify(jwk)), jwk);
  assert.deepEqual(parsePublicKeyJwk(jwk), jwk);
});

test('parsePublicKeyJwk : absente ou illisible → null, sans exception', () => {
  for (const v of [undefined, null, '', 'null', '{pas du json', '[1,2]', 42, true]) {
    assert.equal(parsePublicKeyJwk(v), null, String(v));
  }
});

test('App : plus de JSON.parse direct de user.public_key, profil gardé en chaînes JSON', () => {
  const app = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(!/JSON\.parse\(user\.public_key/.test(app), 'user.public_key doit passer par parsePublicKeyJwk');
  assert.ok(!/Object\.assign\(loggedInUser/.test(app), 'loggedInUser ne doit plus recevoir d\'objets dans ses champs chaîne');
  assert.match(app, /loggedInUser\.public_key = JSON\.stringify\(pubJwk\)/);
});
