import { Router } from 'express';
import crypto from 'crypto';
import { db, toPublicUserDTO } from '../db.js';
import { getUserRoom } from '../sessionStore.js';
import { isValidFormattedField } from '../utils/plusText.js';
import { keptPushTargets, removePushTargets } from '../utils/pushTargets.js';
import { 
  issueSessionCookie,
  authenticateToken, 
  sensitiveRateLimiter, 
  inviteRateLimiter, 
  changePasswordAccountLimiter, 
  resetE2eAccountLimiter, 
  revokeSessionsAccountLimiter,
  profileUpdateAccountLimiter,
  canInteract, 
  isValidAvatarPath,
  isValidScenePath,
  hashPassword, 
  verifyPasswordHash,
  migrateAuthKeyAccountLimiter,
  vaultAccountLimiter
} from '../middleware/auth.js';

// SÉCURITÉ : validation stricte du coffre chiffré — champs, base64, longueurs DÉCODÉES
const isValidVault = (v) => {
  if (!v || typeof v !== 'object') return false;
  const { encryptedKeyBase64, ivBase64 } = v;
  if (typeof encryptedKeyBase64 !== 'string' || typeof ivBase64 !== 'string') return false;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encryptedKeyBase64) || !/^[A-Za-z0-9+/]+={0,2}$/.test(ivBase64)) return false;
  const iv = Buffer.from(ivBase64, 'base64');
  if (iv.length !== 12) return false; // IV AES-GCM = 12 octets
  const enc = Buffer.from(encryptedKeyBase64, 'base64');
  if (enc.length < 256 || enc.length > 4096) return false; // coffre = JWK RSA chiffré
  return true;
};

// SÉCURITÉ : JWK RSA PUBLIC strict — kty, base64url, modulus décodé, AUCUN paramètre privé
const isValidRsaJwk = (k) => {
  if (!k || typeof k !== 'object' || k.kty !== 'RSA') return false;
  for (const p of ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth']) if (k[p] !== undefined) return false;
  if (typeof k.n !== 'string' || typeof k.e !== 'string') return false;
  if (!/^[A-Za-z0-9_-]+$/.test(k.n) || !/^[A-Za-z0-9_-]+$/.test(k.e)) return false;
  const nBytes = Buffer.from(k.n, 'base64url').length;
  if (nBytes < 256 || nBytes > 512) return false; // RSA-2048 .. RSA-4096
  return true;
};

/** Relation non mutuelle ou bloquée (dans un sens ou l'autre) : présence masquée. */
const HIDDEN = '(reverse_c.user_id IS NULL OR reverse_c.blocked = 1 OR contacts.blocked = 1)';

export const createUsersRouter = ({ io, broadcastStatusToContacts, isProd }) => {
  /**
   * Après révocation des sessions (token_version incrémenté) : la connexion temps réel de
   * l'appareil à l'origine de la demande (`keepSocketId`) est conservée avec la nouvelle
   * version ; les autres reçoivent `session_revoked` puis sont coupées. Couper aussi celle de
   * l'appareil courant créait une course : la coupure arrivait avant la réponse HTTP portant
   * le nouveau cookie, et l'appareil se croyait révoqué.
   */
  const cutOtherSessions = (userId, keepSocketId, newTv) => {
    let disconnected = 0;
    for (const sock of io.sockets.sockets.values()) {
      if (!sock.user || sock.user.id !== userId) continue;
      if (keepSocketId && sock.id === keepSocketId) {
        sock.tokenTv = newTv;
        continue;
      }
      try { sock.emit('session_revoked'); } catch { /* ignore */ }
      sock.disconnect(true);
      disconnected++;
    }
    return disconnected;
  };

  const router = Router();

  /**
   * Envoi d'une invitation de contact
   */
  router.post('/invite', authenticateToken, inviteRateLimiter, (req, res) => {
    const { receiverUsername } = req.body;
    const senderId = req.user.id;
    
    const normalizedUsername = String(receiverUsername || '').trim().toLowerCase();
    const receiver = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(normalizedUsername);
    if (!receiver) {
      return res.json({ success: true });
    }
    if (senderId === receiver.id) return res.status(400).json({ error: "Vous ne pouvez pas vous ajouter vous-même.", code: 'invite_self' });
    
    const existingContact = db.prepare('SELECT * FROM contacts WHERE user_id = ? AND contact_id = ?').get(senderId, receiver.id);
    if (existingContact) return res.status(400).json({ error: "Utilisateur déjà présent dans vos contacts.", code: 'invite_already_contact' });

    // Même réponse qu'un compte inexistant (anti-énumération, anti-harcèlement) : le
    // destinataire a bloqué l'expéditeur (il a pu supprimer le contact de son côté et
    // réinviter), ou une invitation est déjà en attente (pas de doublon).
    const blockedByReceiver = db.prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_id = ? AND blocked = 1').get(receiver.id, senderId);
    if (blockedByReceiver) return res.json({ success: true });

    const existingInvite = db.prepare('SELECT * FROM invitations WHERE sender_id = ? AND receiver_id = ? AND status = \'pending\'').get(senderId, receiver.id);
    if (existingInvite) return res.json({ success: true });

    try {
      const stmt = db.prepare('INSERT INTO invitations (sender_id, receiver_id) VALUES (?, ?)');
      stmt.run(senderId, receiver.id);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Erreur lors de l\'envoi de l\'invitation.' });
    }
  });

  /**
   * Invitations en attente
   */
  router.get('/invitations/:userId', authenticateToken, (req, res) => {
    const userId = parseInt(req.params.userId);
    if (req.user.id !== userId) return res.status(403).json({ error: "Accès refusé." });

    const invites = db.prepare(`
      SELECT invitations.id, users.username, users.nickname, users.avatar 
      FROM invitations 
      JOIN users ON invitations.sender_id = users.id 
      WHERE invitations.receiver_id = ? AND invitations.status = 'pending'
    `).all(userId);
    
    res.json(invites);
  });

  /**
   * Accepter une invitation
   */
  router.post('/accept-invite', authenticateToken, (req, res) => {
    const { invitationId } = req.body;
    const userId = req.user.id;

    const invite = db.prepare('SELECT * FROM invitations WHERE id = ?').get(invitationId);

    if (invite && invite.receiver_id === userId && invite.status === 'pending') {
      try {
        db.transaction(() => {
          db.prepare('INSERT OR IGNORE INTO contacts (user_id, contact_id) VALUES (?, ?)').run(invite.sender_id, invite.receiver_id);
          db.prepare('INSERT OR IGNORE INTO contacts (user_id, contact_id) VALUES (?, ?)').run(invite.receiver_id, invite.sender_id);
          db.prepare('UPDATE invitations SET status = ? WHERE id = ?').run('accepted', invitationId);
        })();

        io.to(getUserRoom(invite.sender_id)).emit('contact_accepted');
        io.to(getUserRoom(invite.receiver_id)).emit('contact_accepted');

        res.json({ success: true });
      } catch (err) {
        res.status(500).json({ error: "Erreur lors de l'acceptation." });
      }
    } else {
      res.status(404).json({ error: "Invitation non trouvée ou non autorisée." });
    }
  });

  /**
   * Refuser une invitation
   */
  router.post('/decline-invite', authenticateToken, (req, res) => {
    const { invitationId } = req.body;
    const userId = req.user.id;

    try {
      const invite = db.prepare('SELECT * FROM invitations WHERE id = ?').get(invitationId);
      if (!invite || invite.receiver_id !== userId) {
        return res.status(403).json({ error: "Accès refusé ou invitation introuvable." });
      }

      db.prepare('UPDATE invitations SET status = ? WHERE id = ?').run('declined', invitationId);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Erreur lors du refus de l'invitation." });
    }
  });

  /**
   * Liste des contacts
   */
  router.get('/contacts/:userId', authenticateToken, (req, res) => {
    const userId = parseInt(req.params.userId);
    if (req.user.id !== userId) return res.status(403).json({ error: "Accès refusé." });

    // Présence et profil vivant (statut, message perso, scène) seulement entre contacts
    // MUTUELS et non bloqués, comme en temps réel (broadcastStatusToContacts) : un contact qui
    // m'a supprimé ou bloqué, ou que j'ai bloqué, apparaît hors ligne, sans message perso.
    // Sans cela, il suffisait de recharger la liste pour suivre quelqu'un qui nous avait retiré.
    const contacts = db.prepare(`
      SELECT 
        users.id, 
        users.username, 
        users.nickname, 
        CASE WHEN ${HIDDEN} THEN '' ELSE users.psm END as psm, 
        users.avatar, 
        CASE WHEN ${HIDDEN} THEN NULL ELSE users.scene END as scene, 
        users.global_private, 
        users.public_key, 
        CASE WHEN ${HIDDEN} THEN 'offline' ELSE users.status END as status, 
        contacts.blocked,
        COALESCE(my_cp.is_private, 0) as my_private,
        COALESCE(their_cp.is_private, 0) as their_private
      FROM contacts 
      JOIN users ON contacts.contact_id = users.id 
      LEFT JOIN contacts reverse_c ON reverse_c.user_id = contacts.contact_id AND reverse_c.contact_id = contacts.user_id
      LEFT JOIN conversation_privacy my_cp ON my_cp.owner_id = contacts.user_id AND my_cp.contact_id = contacts.contact_id
      LEFT JOIN conversation_privacy their_cp ON their_cp.owner_id = contacts.contact_id AND their_cp.contact_id = contacts.user_id
      WHERE contacts.user_id = ?
    `).all(userId);
    
    res.json(contacts);
  });

  /**
   * Bloquer / débloquer un contact
   */
  router.post('/contacts/block', authenticateToken, sensitiveRateLimiter, (req, res) => {
    const { block } = req.body || {};
    const contactId = Number(req.body?.contactId);
    const userId = req.user.id;
    if (!Number.isInteger(contactId) || contactId <= 0 || contactId === userId) {
      return res.status(400).json({ error: 'Contact invalide.' });
    }

    try {
      // Seul un contact existant peut être bloqué / débloqué (pas canInteract : il refuserait
      // le déblocage d'un contact bloqué). Aucun événement vers un identifiant arbitraire.
      const result = db.prepare('UPDATE contacts SET blocked = ? WHERE user_id = ? AND contact_id = ?').run(block ? 1 : 0, userId, contactId);
      if (result.changes === 0) return res.status(404).json({ error: 'Contact introuvable.' });

      const blocker = db.prepare('SELECT status FROM users WHERE id = ?').get(userId);
      io.to(getUserRoom(contactId)).emit('user_status_changed', { 
        userId: userId, 
        status: block ? 'offline' : (blocker ? blocker.status : 'online') 
      });

      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Erreur lors de l'opération de blocage." });
    }
  });

  /**
   * Supprimer un contact
   */
  router.post('/contacts/delete', authenticateToken, (req, res) => {
    const { contactId } = req.body;
    const userId = req.user.id;

    try {
      db.prepare('DELETE FROM contacts WHERE user_id = ? AND contact_id = ?').run(userId, contactId);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Erreur lors de la suppression." });
    }
  });

  /**
   * Nouvelle dérivation de la clé d'authentification (liée au serveur, cf. Security.ts) : le
   * client prouve l'ancienne clé et enregistre la nouvelle. Contrairement au changement de mot
   * de passe, rien d'autre ne change : le mot de passe et le coffre sont les mêmes, les autres
   * sessions restent ouvertes (pas de token_version ni de cookie renouvelé).
   */
  router.post('/user/migrate-auth-key', authenticateToken, sensitiveRateLimiter, async (req, res) => {
    const { oldAuthKeyHex, newAuthKeyHex } = req.body || {};
    const userId = req.user.id;
    if (!migrateAuthKeyAccountLimiter.attempt(userId).allowed) {
      return res.status(429).json({ error: 'Trop de tentatives. Veuillez réessayer plus tard.' });
    }
    if (!/^[a-fA-F0-9]{64}$/.test(String(oldAuthKeyHex)) || !/^[a-fA-F0-9]{64}$/.test(String(newAuthKeyHex))) {
      return res.status(400).json({ error: "Format des clés d'authentification invalide (hex 256 bits requis)." });
    }
    const user = db.prepare('SELECT password_hash, salt FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });
    if (!(await verifyPasswordHash(oldAuthKeyHex, user.salt, user.password_hash))) {
      return res.status(401).json({ error: 'Clé d\'authentification actuelle incorrecte.' });
    }
    const newSalt = crypto.randomBytes(16).toString('hex');
    try {
      const newHash = await hashPassword(newAuthKeyHex, newSalt);
      db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').run(newHash, newSalt, userId);
      migrateAuthKeyAccountLimiter.reset(userId);
      res.json({ success: true });
    } catch (err) {
      console.error('Erreur migration clé d\'authentification :', err);
      res.status(500).json({ error: 'Erreur lors de la mise à jour.' });
    }
  });

  /**
   * Coffre de clés (clé privée chiffrée par le mot de passe), remis seulement contre la PREUVE
   * du mot de passe (clé d'authentification). Il n'est plus dans GET /api/user/me : une
   * session volée (cookie) ne permet plus d'emporter le coffre pour attaquer le mot de passe
   * hors ligne, seulement de l'essayer en ligne, 10 fois par 15 min (compteur commun à toutes
   * les preuves du mot de passe avec session, cf. passwordProofAccountLimiter). La connexion,
   * sans session, a ses propres plafonds (docs/SECURITY_E2E.md). `legacyAuthKeyHex` :
   * compte pas encore migré vers la clé liée au serveur ; les deux sont vérifiées dans la
   * même tentative.
   */
  router.post('/user/vault', authenticateToken, sensitiveRateLimiter, async (req, res) => {
    const userId = req.user.id;
    const { authKeyHex, legacyAuthKeyHex } = req.body || {};
    const isKey = (k) => typeof k === 'string' && /^[a-fA-F0-9]{64}$/.test(k);
    if (!isKey(authKeyHex) || (legacyAuthKeyHex !== undefined && legacyAuthKeyHex !== null && !isKey(legacyAuthKeyHex))) {
      return res.status(400).json({ error: "Format de la clé d'authentification invalide (hex 256 bits requis)." });
    }
    if (!vaultAccountLimiter.attempt(userId).allowed) {
      return res.status(429).json({ error: 'Trop de mots de passe erronés. Réessayez plus tard.', code: 'rate_limited' });
    }
    const user = db.prepare('SELECT password_hash, salt, encrypted_private_key FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });
    const ok = (await verifyPasswordHash(authKeyHex, user.salt, user.password_hash))
      || (isKey(legacyAuthKeyHex) && await verifyPasswordHash(legacyAuthKeyHex, user.salt, user.password_hash));
    if (!ok) return res.status(401).json({ error: 'Mot de passe incorrect.', code: 'wrong_password' });
    vaultAccountLimiter.reset(userId);
    if (!user.encrypted_private_key) return res.status(404).json({ error: 'Aucun coffre de clés pour ce compte.', code: 'no_vault' });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, vault: user.encrypted_private_key });
  });

  /**
   * Clé publique E2EE d'un utilisateur
   */
  router.get('/user/:userId/public-key', authenticateToken, sensitiveRateLimiter, (req, res) => {
    const targetId = parseInt(req.params.userId, 10);
    if (isNaN(targetId)) return res.status(400).json({ error: "Identifiant utilisateur invalide." });

    if (req.user.id !== targetId && !canInteract(req.user.id, targetId).allowed) {
      return res.status(403).json({ error: "Accès refusé." });
    }

    const user = db.prepare('SELECT public_key FROM users WHERE id = ?').get(targetId);
    if (user && user.public_key) {
      try {
        res.json({ publicKey: JSON.parse(user.public_key) });
      } catch (e) {
        res.status(500).json({ error: "Données de clé corrompues." });
      }
    } else {
      res.status(404).json({ error: "Clé publique introuvable." });
    }
  });

  /**
   * Sauvegarde des clés E2E
   */
  router.post('/user/keys', authenticateToken, sensitiveRateLimiter, async (req, res) => {
    const { publicKey, encryptedPrivateKey, authKeyHex } = req.body;
    const userId = req.user.id;

    if (!isValidRsaJwk(publicKey)) {
      return res.status(400).json({ error: "Clé publique invalide (JWK RSA requis)." });
    }
    if (!isValidVault(encryptedPrivateKey)) {
      return res.status(400).json({ error: "Coffre de clés invalide (encryptedKeyBase64/ivBase64 requis)." });
    }

    // SÉCURITÉ : toute écriture de l'identité cryptographique (première installation
    // comprise) exige la preuve du mot de passe. Sans cela, une session volée sur un
    // compte qui n'a pas encore de clés (inscrit mais jamais connecté) pourrait y
    // installer la paire de clés de l'attaquant.
    if (!authKeyHex || typeof authKeyHex !== 'string' || !/^[a-fA-F0-9]{64}$/.test(authKeyHex)) {
      return res.status(403).json({ error: "Clé d'authentification requise pour enregistrer des clés." });
    }
    // Essais de mot de passe limités par compte, avec le même compteur que /user/vault : une
    // session volée ne peut pas tester des mots de passe plus vite en alternant les deux routes.
    if (!vaultAccountLimiter.attempt(userId).allowed) {
      return res.status(429).json({ error: 'Trop de mots de passe erronés. Réessayez plus tard.', code: 'rate_limited' });
    }
    const existing = db.prepare('SELECT password_hash, salt FROM users WHERE id = ?').get(userId);
    if (!existing || !(await verifyPasswordHash(authKeyHex, existing.salt, existing.password_hash))) {
      return res.status(403).json({ error: "Clé d'authentification invalide." });
    }
    vaultAccountLimiter.reset(userId);

    try {
      db.prepare('UPDATE users SET public_key = ?, encrypted_private_key = ? WHERE id = ?')
        .run(JSON.stringify(publicKey), JSON.stringify(encryptedPrivateKey), userId);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Erreur lors de la sauvegarde des clés." });
    }
  });

  /**
   * Réinitialisation d'urgence des clés E2E
   */
  router.post('/user/reset-e2e-keys', authenticateToken, sensitiveRateLimiter, async (req, res) => {
    const userId = req.user.id;
    const { authKeyHex, publicKey, encryptedPrivateKey } = req.body;

    const resetLimit = resetE2eAccountLimiter.attempt(userId);
    if (!resetLimit.allowed) {
      return res.status(429).json({ error: "Trop de tentatives de réinitialisation E2E. Veuillez réessayer plus tard." });
    }

    if (req.body.userId !== undefined && Number(req.body.userId) !== userId) {
      return res.status(403).json({ error: "Action non autorisée : vous ne pouvez réinitialiser que votre propre identité." });
    }

    if (!authKeyHex || typeof authKeyHex !== 'string' || !/^[a-fA-F0-9]{64}$/.test(authKeyHex)) {
      return res.status(400).json({ error: "Format de la clé d'authentification invalide (hex 256 bits requis)." });
    }

    if (!isValidRsaJwk(publicKey) || !isValidVault(encryptedPrivateKey)) {
      return res.status(400).json({ error: "Clés cryptographiques invalides ou manquantes." });
    }

    const user = db.prepare('SELECT id, username, salt, password_hash, token_version FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(404).json({ error: "Utilisateur introuvable." });
    }

    if (!(await verifyPasswordHash(authKeyHex, user.salt, user.password_hash))) {
      return res.status(401).json({ error: "Mot de passe incorrect." });
    }

    try {
      db.transaction(() => {
        db.prepare('UPDATE users SET public_key = ?, encrypted_private_key = ? WHERE id = ?')
          .run(JSON.stringify(publicKey), JSON.stringify(encryptedPrivateKey), userId);

        db.prepare('DELETE FROM messages WHERE sender_id = ? OR receiver_id = ?')
          .run(userId, userId);

        db.prepare('DELETE FROM conversation_read_cursors WHERE user_id = ? OR contact_id = ?')
          .run(userId, userId);

        db.prepare('UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?')
          .run(userId);

        // Toutes les sessions sont révoquées : plus aucun appareil (même hors ligne en ce moment)
        // ne doit recevoir de notification
        removePushTargets(userId);
      })();

      const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      broadcastStatusToContacts(userId, toPublicUserDTO(updatedUser));

      try {
        io.in(getUserRoom(userId)).disconnectSockets(true);
      } catch (e) {
        console.warn("[E2EE Reset] Erreur déconnexion sockets:", e);
      }

      resetE2eAccountLimiter.reset(userId);
      res.json({ success: true, message: "Clés E2E réinitialisées avec succès." });
    } catch (err) {
      console.error("[E2EE Reset] Erreur lors de la réinitialisation:", err);
      res.status(500).json({ error: "Erreur lors de la réinitialisation des clés E2E." });
    }
  });

  /**
   * Mode privé global
   */
  router.post('/user/global-private', authenticateToken, (req, res) => {
    const { globalPrivate } = req.body;
    const userId = req.user.id;
    if (!profileUpdateAccountLimiter.attempt(userId).allowed) {
      return res.status(429).json({ error: 'Trop de modifications, réessayez dans un instant.', code: 'profile_rate_limited' });
    }

    try {
      db.prepare('UPDATE users SET global_private = ? WHERE id = ?').run(globalPrivate ? 1 : 0, userId);
      const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);

      broadcastStatusToContacts(userId, toPublicUserDTO(updatedUser));
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Erreur lors de la mise à jour." });
    }
  });

  /**
   * Mise à jour du profil
   */
  router.post('/user/update', authenticateToken, (req, res) => {
    const { nickname, psm, avatar, scene, status } = req.body;
    const userId = req.user.id;
    // Chaque modification est diffusée aux contacts : limite par compte contre une boucle de spam
    if (!profileUpdateAccountLimiter.attempt(userId).allowed) {
      return res.status(429).json({ error: 'Trop de modifications, réessayez dans un instant.', code: 'profile_rate_limited' });
    }

    // Longueur VISIBLE (sans balises de mise en forme) : 50 / 150 ; brute bornée à 300 / 600
    if (nickname !== undefined && !isValidFormattedField(nickname, 50, 300)) return res.status(400).json({ error: "Surnom invalide (max 50 caractères).", code: 'nickname_invalid' });
    if (psm !== undefined && !isValidFormattedField(psm, 150, 600)) return res.status(400).json({ error: "Message personnel invalide (max 150 caractères)." });

    if (avatar && !isValidAvatarPath(avatar)) return res.status(400).json({ error: "Image d'avatar invalide." });
    if (scene && !isValidScenePath(scene)) return res.status(400).json({ error: "Scène invalide." });

    const allowedStatus = ['online', 'busy', 'away', 'offline'];

    try {
      const currentUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      if (!currentUser) return res.status(404).json({ error: "Utilisateur non trouvé." });

      const newNickname = nickname !== undefined ? nickname : currentUser.nickname;
      const newPsm = psm !== undefined ? psm : currentUser.psm;
      const newAvatar = avatar !== undefined ? avatar : currentUser.avatar;
      const newScene = scene !== undefined ? scene : currentUser.scene;
      const newStatus = status !== undefined && allowedStatus.includes(status) ? status : currentUser.status;

      const stmt = db.prepare('UPDATE users SET nickname = ?, psm = ?, avatar = ?, scene = ?, status = ? WHERE id = ?');
      stmt.run(newNickname, newPsm, newAvatar, newScene, newStatus, userId);

      const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      // `signedIn` : uniquement un vrai passage de hors ligne à visible (ex. « Apparaître hors
      // ligne » → « Disponible ») — jamais une simple modification de pseudo ou d'avatar.
      const signedIn = currentUser.status === 'offline' && newStatus !== 'offline';
      broadcastStatusToContacts(userId, { ...toPublicUserDTO(updatedUser), signedIn });

      res.json({ success: true, user: toPublicUserDTO(updatedUser) });
    } catch (err) {
      console.error("Update profile error:", err);
      res.status(500).json({ error: "Erreur lors de la mise à jour du profil." });
    }
  });

  /**
   * Changement de mot de passe (Zero-Knowledge)
   */
  router.post('/user/change-password', authenticateToken, sensitiveRateLimiter, async (req, res) => {
    const { oldAuthKeyHex, newAuthKeyHex, newEncryptedPrivateKey } = req.body;
    const oldKey = oldAuthKeyHex || req.body.oldPassword;
    const newKey = newAuthKeyHex || req.body.newPassword;
    const newVault = newEncryptedPrivateKey || req.body.newVault;
    const userId = req.user.id;

    const changeLimit = changePasswordAccountLimiter.attempt(userId);
    if (!changeLimit.allowed) {
      return res.status(429).json({ error: "Trop de tentatives de changement de mot de passe. Veuillez réessayer plus tard." });
    }

    if (!oldKey || !newKey || !/^[a-fA-F0-9]{64}$/.test(oldKey) || !/^[a-fA-F0-9]{64}$/.test(newKey)) {
      return res.status(400).json({ error: "Format des clés d'authentification invalide (hex 256 bits requis)." });
    }

    const user = db.prepare('SELECT password_hash, salt FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });

    if (!(await verifyPasswordHash(oldKey, user.salt, user.password_hash))) {
      return res.status(401).json({ error: 'Ancien mot de passe incorrect.' });
    }

    // SÉCURITÉ : si un coffre existe déjà, un nouveau coffre est OBLIGATOIRE
    // (sinon le mot de passe change mais le coffre reste chiffré avec l'ancienne clé → désync).
    const vaultRow = db.prepare('SELECT encrypted_private_key FROM users WHERE id = ?').get(userId);
    if (vaultRow && vaultRow.encrypted_private_key && !newVault) {
      return res.status(400).json({ error: "Le nouveau coffre de clés est requis pour changer le mot de passe." });
    }
    if (newVault && !isValidVault(newVault)) {
      return res.status(400).json({ error: "Coffre de clés invalide (encryptedKeyBase64/ivBase64 requis)." });
    }

    const newSalt = crypto.randomBytes(16).toString('hex');
    let newHash;
    try {
      newHash = await hashPassword(newKey, newSalt);
    } catch (err) {
      console.error("Change password hash error:", err);
      return res.status(500).json({ error: 'Erreur lors du changement de mot de passe.' });
    }

    try {
      db.transaction(() => {
        if (newVault) {
          db.prepare('UPDATE users SET password_hash = ?, salt = ?, encrypted_private_key = ? WHERE id = ?')
            .run(newHash, newSalt, JSON.stringify(newVault), userId);
        } else {
          db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?')
            .run(newHash, newSalt, userId);
        }
        db.prepare('UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?').run(userId);
        // Les autres appareils sont déconnectés : ils ne reçoivent plus de notifications non plus
        removePushTargets(userId, keptPushTargets(req.body));
      })();

      const newTv = (db.prepare('SELECT token_version FROM users WHERE id = ?').get(userId) || {}).token_version || 0;
      issueSessionCookie(req, res, { id: userId, username: req.user.username, tv: newTv, remember: Boolean(req.tokenPayload?.rm) }, isProd);
      // Appareil courant conservé (`socketId`), autres appareils coupés
      const keepSocketId = typeof req.body.socketId === 'string' && req.body.socketId.length <= 64 ? req.body.socketId : null;
      cutOtherSessions(userId, keepSocketId, newTv);

      changePasswordAccountLimiter.reset(userId);
      res.json({ success: true });
    } catch (err) {
      console.error("Change password error:", err);
      res.status(500).json({ error: 'Erreur lors du changement de mot de passe.' });
    }
  });

  /**
   * Déconnecter mes autres sessions (Options → Sécurité)
   *
   * Même mécanisme que le changement de mot de passe : le compteur de sessions du compte
   * (token_version) augmente, ce qui invalide toutes les connexions ouvertes, puis CET appareil
   * reçoit aussitôt un nouveau cookie valide. Les connexions temps réel des autres appareils
   * reçoivent `session_revoked` et sont coupées ; celle de l'appareil courant (`socketId`) est
   * conservée. Les abonnements Push des autres appareils sont supprimés (un téléphone perdu ne
   * reçoit plus de notifications), sauf celui de cet appareil (`keepPushEndpoint` pour le
   * navigateur, `keepFcmToken` pour l'app Android).
   */
  router.post('/sessions/revoke-others', authenticateToken, sensitiveRateLimiter, (req, res) => {
    const userId = req.user.id;
    const limit = revokeSessionsAccountLimiter.attempt(userId);
    if (!limit.allowed) {
      return res.status(429).json({ error: "Trop de demandes. Veuillez réessayer plus tard." });
    }
    const { socketId } = req.body || {};
    const currentSocketId = typeof socketId === 'string' && socketId.length <= 64 ? socketId : null;

    try {
      let pushRemoved = 0;
      db.transaction(() => {
        db.prepare('UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?').run(userId);
        pushRemoved = removePushTargets(userId, keptPushTargets(req.body));
      })();

      const newTv = (db.prepare('SELECT token_version FROM users WHERE id = ?').get(userId) || {}).token_version || 0;
      issueSessionCookie(req, res, { id: userId, username: req.user.username, tv: newTv, remember: Boolean(req.tokenPayload?.rm) }, isProd);

      const disconnected = cutOtherSessions(userId, currentSocketId, newTv);

      res.json({ success: true, disconnected, pushRemoved });
    } catch (err) {
      console.error("Revoke sessions error:", err);
      res.status(500).json({ error: "Erreur lors de la déconnexion des autres sessions." });
    }
  });

  return router;
};
