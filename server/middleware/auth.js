import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { fileURLToPath } from 'url';
import { db } from '../db.js';
import { getClientRateKey } from '../clientIdentity.js';
import { createAccountRateLimiter } from '../accountRateLimiter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const getJwtSecret = () => {
  const envSecret = process.env.JWT_SECRET ? process.env.JWT_SECRET.trim() : null;
  const FORBIDDEN_SECRETS = ['wlm_classic_secret_key', 'secret', 'jwt_secret', 'password', '123456', 'changeme'];

  if (envSecret) {
    if (FORBIDDEN_SECRETS.includes(envSecret) || envSecret.length < 32) {
      console.error("[FATAL SECURITY] Le secret JWT fourni dans JWT_SECRET est trop faible ou interdit (minimum 32 caractères requis).");
      process.exit(1);
    }
    return envSecret;
  }

  const secretPath = path.join(__dirname, '../../.jwt_secret');
  if (fs.existsSync(secretPath)) {
    try {
      const savedSecret = fs.readFileSync(secretPath, 'utf8').trim();
      if (savedSecret && savedSecret.length >= 64 && !FORBIDDEN_SECRETS.includes(savedSecret)) {
        return savedSecret;
      }
    } catch (e) {
      console.warn("[Security] Impossible de lire .jwt_secret existant:", e.message);
    }
  }

  const generatedSecret = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretPath, generatedSecret, { mode: 0o600 });
    console.log("[Security] Nouveau secret JWT fort (256 bits) généré et stocké dans .jwt_secret.");
  } catch (err) {
    console.warn("[Security] Impossible d'écrire .jwt_secret sur le disque, secret conservé en mémoire pour ce processus.");
  }
  return generatedSecret;
};

export const SECRET = getJwtSecret();

export const parseCookies = (cookieHeader) => {
  const list = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return list;
  cookieHeader.split(';').forEach(cookie => {
    const parts = cookie.split('=');
    const name = parts.shift()?.trim();
    if (!name) return;
    const value = parts.join('=').trim();
    try {
      list[name] = decodeURIComponent(value);
    } catch {
      list[name] = value;
    }
  });
  return list;
};

// Durée de session : 24 h, ou 30 jours glissants pour un appareil mémorisé (« se souvenir de
// cet appareil », marqueur `rm` dans le jeton). Le jeton d'un appareil mémorisé est réémis
// par GET /api/user/me dès qu'il a plus de 12 h : la session reste ouverte tant que l'appareil
// sert au moins une fois par mois. La révocation (token_version) s'applique toujours.
export const SESSION_TTL_S = 24 * 60 * 60;
export const REMEMBERED_SESSION_TTL_S = 30 * 24 * 60 * 60;
export const SESSION_RENEW_AFTER_S = 12 * 60 * 60;

/** Signe le JWT de session et le pose en cookie HttpOnly SameSite=Strict. */
export const issueSessionCookie = (req, res, { id, username, tv, remember }, isProd) => {
  const ttl = remember ? REMEMBERED_SESSION_TTL_S : SESSION_TTL_S;
  const payload = remember ? { id, username, tv, rm: 1 } : { id, username, tv };
  const token = jwt.sign(payload, SECRET, { expiresIn: ttl });
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const isSecure = (isProd || Boolean(req.headers['cf-ray'] || isHttps)) && isHttps;
  res.cookie('token', token, {
    httpOnly: true,
    secure: isSecure,
    sameSite: 'strict',
    maxAge: ttl * 1000,
    path: '/'
  });
  return token;
};

export const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  let token = authHeader && authHeader.split(' ')[1];
  // Un client qui n'a pas le JWT en mémoire peut envoyer « Bearer undefined » :
  // on l'ignore pour retomber sur le cookie HttpOnly au lieu de répondre 403.
  if (token === 'undefined' || token === 'null') token = undefined;

  // Fallback sécurisé : Cookie HttpOnly (SameSite=Strict)
  if (!token && req.headers.cookie) {
    const cookies = parseCookies(req.headers.cookie);
    token = cookies.token;
  }
  
  if (!token) return res.status(401).json({ error: "Non autorisé. Token manquant." });

  jwt.verify(token, SECRET, { algorithms: ['HS256'] }, (err, payload) => {
    if (err || !payload || !payload.id) return res.status(403).json({ error: "Token invalide ou expiré." });
    
    // Vérifier que l'utilisateur existe toujours en base de données
    const dbUser = db.prepare('SELECT id, username, token_version FROM users WHERE id = ?').get(payload.id);
    if (!dbUser) return res.status(401).json({ error: "Compte utilisateur introuvable ou révoqué." });

    // SÉCURITÉ : Vérifier que le token n'a pas été révoqué (changement de mot de passe, etc.)
    const currentTv = dbUser.token_version || 0;
    const tokenTv = payload.tv !== undefined ? payload.tv : 0;
    if (tokenTv !== currentTv) {
      // `code` : permet au client de distinguer une session révoquée d'un simple échec réseau
      return res.status(401).json({ error: "Session révoquée. Veuillez vous reconnecter.", code: 'session_revoked' });
    }

    req.user = dbUser;
    req.tokenPayload = payload;
    next();
  });
};

// Paramètres PBKDF2 côté serveur. INCHANGÉS volontairement : ils doivent rester
// identiques pour vérifier les hashs déjà stockés en base.
const PBKDF2_ITERATIONS = 210000;
const PBKDF2_KEYLEN = 64;
const PBKDF2_DIGEST = 'sha512';

/**
 * Hash ASYNCHRONE de la clé d'authentification.
 * PERFORMANCE/DoS : `pbkdf2Sync` (~100 ms) bloquait toute la boucle d'événements
 * (HTTP + Socket.IO) à chaque login. `crypto.pbkdf2` s'exécute dans le pool libuv.
 */
// CALCULS PBKDF2 SIMULTANÉS BORNÉS : chacun occupe un fil du pool de libuv (4 par défaut), que
// partagent aussi les accès disque et DNS. Sans borne, un flot de connexions (même vers des
// comptes inexistants, cf. burnPasswordCheck) saturait le pool et figeait le serveur. Au plus
// 2 calculs à la fois ; au-delà, file d'attente de 200, puis refus (`code: 'auth_busy'`).
const PBKDF2_MAX_CONCURRENT = 2;
const PBKDF2_MAX_QUEUE = 200;
let pbkdf2Running = 0;
const pbkdf2Queue = [];
const runPbkdf2 = (authKeyHex, salt) => new Promise((resolve, reject) => {
  crypto.pbkdf2(authKeyHex, salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_DIGEST, (err, derived) => {
    if (err) reject(err);
    else resolve(derived.toString('hex'));
  });
});
export const hashPassword = async (authKeyHex, salt) => {
  if (pbkdf2Running >= PBKDF2_MAX_CONCURRENT) {
    if (pbkdf2Queue.length >= PBKDF2_MAX_QUEUE) {
      throw Object.assign(new Error('Serveur occupé (calculs de mots de passe en attente).'), { code: 'auth_busy' });
    }
    await new Promise((resolve) => pbkdf2Queue.push(resolve));
  } else {
    pbkdf2Running++;
  }
  try {
    return await runPbkdf2(authKeyHex, salt);
  } finally {
    // Place transmise directement au suivant de la file (le compteur ne redescend pas entre-temps)
    const next = pbkdf2Queue.shift();
    if (next) next();
    else pbkdf2Running--;
  }
};

export const verifyPasswordHash = async (authKeyHex, salt, storedHash) => {
  if (!authKeyHex || !salt || !storedHash || typeof storedHash !== 'string') return false;
  const calculatedHash = await hashPassword(authKeyHex, salt);
  const bufCalc = Buffer.from(calculatedHash, 'hex');
  const bufStored = Buffer.from(storedHash, 'hex');
  if (bufCalc.length !== bufStored.length) return false;
  return crypto.timingSafeEqual(bufCalc, bufStored);
};

// SÉCURITÉ (anti-énumération temporelle) : quand le compte n'existe pas, on effectue
// quand même un calcul PBKDF2 complet contre un hash factice, pour que la réponse
// prenne le même temps qu'un mauvais mot de passe sur un compte existant.
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
const DUMMY_HASH = crypto.randomBytes(PBKDF2_KEYLEN).toString('hex');
export const burnPasswordCheck = async (authKeyHex) => {
  await verifyPasswordHash(String(authKeyHex || ''), DUMMY_SALT, DUMMY_HASH);
  return false;
};

export const safeTokenEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  try { return crypto.timingSafeEqual(bufA, bufB); } catch { return false; }
};

// Avatar et scène : UNIQUEMENT un fichier des dossiers d'images intégrés. Ces valeurs sont
// affichées chez les contacts dans un `url(...)` CSS : avec l'ancien contrôle (« commence par
// /assets/ »), une valeur comme `/assets/x), url(https://…` ajoutait une ressource externe
// chargée chez chaque contact (pistage de leur adresse IP).
const ASSET_IMAGE = '[A-Za-z0-9_-]{1,64}\\.(?:png|jpe?g|gif|webp)';
const AVATAR_PATH_RE = new RegExp(`^/assets/usertiles/${ASSET_IMAGE}$`);
const SCENE_PATH_RE = new RegExp(`^/assets/scenes/${ASSET_IMAGE}$`);
export const isValidAvatarPath = (p) => typeof p === 'string' && AVATAR_PATH_RE.test(p);
export const isValidScenePath = (p) => typeof p === 'string' && SCENE_PATH_RE.test(p);

export const canInteract = (senderId, targetId) => {
  const sId = parseInt(senderId, 10);
  const tId = parseInt(targetId, 10);
  if (isNaN(sId) || isNaN(tId) || sId <= 0 || tId <= 0) {
    return { allowed: false, reason: "Identifiants invalides." };
  }
  if (sId === tId) {
    return { allowed: false, reason: "Action impossible sur son propre compte." };
  }

  // Vérifier l'existence de la cible
  const targetUser = db.prepare('SELECT id FROM users WHERE id = ?').get(tId);
  if (!targetUser) {
    return { allowed: false, reason: "Utilisateur destinataire introuvable." };
  }

  // Vérifier la relation dans contacts (target -> sender)
  const targetRelation = db.prepare('SELECT status, blocked FROM contacts WHERE user_id = ? AND contact_id = ?').get(tId, sId);
  if (!targetRelation) {
    return { allowed: false, reason: "Ce contact n'est pas dans votre liste d'amis." };
  }
  if (Number(targetRelation.blocked) === 1) {
    return { allowed: false, reason: "Vous ne pouvez pas interagir avec cet utilisateur (bloqué)." };
  }

  // Vérifier la relation dans contacts (sender -> target)
  const senderRelation = db.prepare('SELECT status, blocked FROM contacts WHERE user_id = ? AND contact_id = ?').get(sId, tId);
  if (!senderRelation) {
    return { allowed: false, reason: "Ce contact n'est pas dans votre liste d'amis." };
  }
  if (Number(senderRelation.blocked) === 1) {
    return { allowed: false, reason: "Vous avez bloqué ce contact." };
  }

  return { allowed: true };
};

// Rate Limiters
export const rateLimitStorage = new Map();
export const authRateLimiter = (req, res, next) => {
  const ip = getClientRateKey(req);
  if (!ip) return res.status(400).json({ error: "Adresse IP cliente non déterminable." });

  const now = Date.now();
  const windowMs = 60000;
  const limit = 10;

  if (!rateLimitStorage.has(ip)) {
    rateLimitStorage.set(ip, []);
  }

  let timestamps = rateLimitStorage.get(ip).filter(ts => now - ts < windowMs);
  if (timestamps.length >= limit) {
    console.warn(`[Security] Rate limit atteint pour l'IP: ${ip}`);
    return res.status(429).json({ error: "Trop de tentatives. Veuillez réessayer dans une minute.", code: 'rate_limited' });
  }

  timestamps.push(now);
  rateLimitStorage.set(ip, timestamps);
  next();
};

export const uploadRateLimitStorage = new Map();
export const uploadRateLimiter = (req, res, next) => {
  const ip = getClientRateKey(req);
  if (!ip) return res.status(400).json({ error: "Adresse IP cliente non déterminable." });

  const now = Date.now();
  const windowMs = 60000;
  const limit = 5;

  if (!uploadRateLimitStorage.has(ip)) {
    uploadRateLimitStorage.set(ip, []);
  }

  let timestamps = uploadRateLimitStorage.get(ip).filter(ts => now - ts < windowMs);
  if (timestamps.length >= limit) {
    console.warn(`[Security] Upload rate limit atteint pour l'IP: ${ip}`);
    return res.status(429).json({ error: "Trop d'envois de fichiers. Veuillez réessayer dans une minute." });
  }

  timestamps.push(now);
  uploadRateLimitStorage.set(ip, timestamps);
  next();
};

// Connexion : 10 échecs par (identifiant + IP) sur 15 min — un tiers ne peut plus bloquer un
// compte en tapant 10 mauvais mots de passe depuis chez lui — et, contre une attaque répartie
// sur plusieurs adresses, un plafond large par identifiant seul.
export const loginAccountLimiter = createAccountRateLimiter({ windowMs: 15 * 60 * 1000, limit: 10 });
export const loginUsernameLimiter = createAccountRateLimiter({ windowMs: 15 * 60 * 1000, limit: 100 });
// Preuve du mot de passe avec une session (cookie) : coffre, clés, changement de mot de passe,
// migration de la clé, réinitialisation E2EE. UN SEUL compteur par compte, 10 essais par
// 15 min, remis à zéro au succès : chaque route avait le sien, une session volée pouvait donc
// tester ~40 mots de passe par 15 min en alternant les routes.
export const passwordProofAccountLimiter = createAccountRateLimiter({ windowMs: 15 * 60 * 1000, limit: 10 });
export const migrateAuthKeyAccountLimiter = passwordProofAccountLimiter;
export const changePasswordAccountLimiter = passwordProofAccountLimiter;
export const resetE2eAccountLimiter = passwordProofAccountLimiter;
export const vaultAccountLimiter = passwordProofAccountLimiter;
export const signupAccountLimiter = createAccountRateLimiter({ windowMs: 15 * 60 * 1000, limit: 5 });
export const revokeSessionsAccountLimiter = createAccountRateLimiter({ windowMs: 15 * 60 * 1000, limit: 10 });
// Profil, statut et mode privé : chaque modification est diffusée à tous les contacts.
// Large pour un usage normal (absence automatique, édition), mais bloque une boucle de spam.
export const profileUpdateAccountLimiter = createAccountRateLimiter({ windowMs: 60 * 1000, limit: 30 });

export const accountLimiters = [
  loginAccountLimiter,
  loginUsernameLimiter,
  passwordProofAccountLimiter,
  signupAccountLimiter,
  revokeSessionsAccountLimiter,
  profileUpdateAccountLimiter
];

export const createIpRateLimiter = ({ windowMs, limit, message }) => {
  const store = new Map();
  const limiter = (req, res, next) => {
    const ip = getClientRateKey(req);
    if (!ip) return res.status(400).json({ error: "Adresse IP cliente non déterminable." });
    const now = Date.now();
    const timestamps = (store.get(ip) || []).filter(ts => now - ts < windowMs);
    if (timestamps.length >= limit) {
      return res.status(429).json({ error: message });
    }
    timestamps.push(now);
    store.set(ip, timestamps);
    next();
  };
  limiter.cleanup = () => {
    const now = Date.now();
    for (const [ip, timestamps] of store.entries()) {
      const active = timestamps.filter(ts => now - ts < windowMs);
      if (active.length === 0) store.delete(ip);
      else store.set(ip, active);
    }
  };
  return limiter;
};

export const inviteRateLimiter = createIpRateLimiter({ windowMs: 60 * 1000, limit: 20, message: "Trop d'invitations envoyées. Veuillez réessayer dans une minute." });
export const captchaRateLimiter = createIpRateLimiter({ windowMs: 60 * 1000, limit: 30, message: "Trop de demandes de captcha. Veuillez réessayer dans une minute." });
export const sensitiveRateLimiter = createIpRateLimiter({ windowMs: 60 * 1000, limit: 60, message: "Trop de requêtes. Veuillez ralentir." });

export const ipRateLimiters = [inviteRateLimiter, captchaRateLimiter, sensitiveRateLimiter];
