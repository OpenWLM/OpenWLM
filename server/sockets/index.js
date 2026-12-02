import jwt from 'jsonwebtoken';
import { db, toPublicUserDTO } from '../db.js';
import { 
  getUserRoom, 
  isUserOnline, 
  addUserSocket, 
  removeUserSocket,
  socketToUser,
  userSockets
} from '../sessionStore.js';
import { SECRET, parseCookies } from '../middleware/auth.js';
import { activeGames, getGamePlayers, pendingGameInvites } from '../routes/games.js';
import { registerMessageHandlers } from './messages.js';
import { registerWebRtcHandlers } from './webrtc.js';
import { registerGameHandlers } from './games.js';
import { isAllowed } from '../utils/rateWindow.js';

// Options → Connexion : mesures du temps de réponse (diag_ping), par connexion
const diagPingLimits = new Map();

export const disconnectTimers = new Map();

const CONNECT_STATUSES = ['online', 'busy', 'away', 'offline'];

export const setupSocketHandlers = (io, broadcastStatusToContacts) => {
  /**
   * Statut appliqué quand la PREMIÈRE session d'un compte se connecte.
   * Le client indique le statut voulu (handshake `auth.status` : dernier statut choisi à la
   * main, ou celui de l'écran de connexion). Sans indication valide (ancien client), on garde
   * l'ancien comportement : un compte « offline » repasse « online ». Un « offline » demandé
   * (« Apparaître hors ligne ») reste hors ligne : rien n'est diffusé en ligne aux contacts.
   */
  const applyStatusOnConnect = (userId, requestedStatus) => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) return;
    const requested = CONNECT_STATUSES.includes(requestedStatus) ? requestedStatus : null;
    const target = requested ?? (user.status === 'offline' ? 'online' : user.status);
    // Vraie connexion (vue par les contacts) : passage de hors ligne à un statut visible
    const signedIn = user.status === 'offline' && target !== 'offline';
    const changed = target !== user.status;
    if (changed) {
      db.prepare('UPDATE users SET status = ? WHERE id = ?').run(target, userId);
      user.status = target;
    }
    if (changed) broadcastStatusToContacts(userId, { ...toPublicUserDTO(user), signedIn });
  };

  // Connexions simultanées par compte (onglets, fenêtres détachées, téléphone, PC…)
  const MAX_SOCKETS_PER_USER = 20;

  // Middleware d'authentification Socket.IO
  io.use((socket, next) => {
    let token = socket.handshake.auth?.token;
    if (!token && socket.handshake.headers?.cookie) {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      token = cookies.token;
    }
    if (!token) return next(new Error("Erreur d'authentification : Token manquant"));

    jwt.verify(token, SECRET, { algorithms: ['HS256'] }, (err, payload) => {
      if (err || !payload || !payload.id) return next(new Error("Erreur d'authentification : Token invalide ou expiré"));

      const dbUser = db.prepare('SELECT id, username, token_version FROM users WHERE id = ?').get(payload.id);
      if (!dbUser) return next(new Error("Erreur d'authentification : Compte utilisateur introuvable ou révoqué"));

      const currentTv = dbUser.token_version || 0;
      const tokenTv = payload.tv !== undefined ? payload.tv : 0;
      if (tokenTv !== currentTv) {
        const revoked = new Error("Session révoquée. Veuillez vous reconnecter.");
        revoked.data = { code: 'session_revoked' }; // lu par le client (connect_error)
        return next(revoked);
      }

      // Au plus MAX_SOCKETS_PER_USER connexions par compte : au-delà, la plus ancienne est
      // fermée (une connexion légitime l'emporte toujours sur une connexion « fantôme »)
      const existing = userSockets.get(Number(dbUser.id));
      if (existing && existing.size >= MAX_SOCKETS_PER_USER) {
        const oldest = io.sockets.sockets.get(existing.values().next().value);
        if (oldest) oldest.disconnect(true);
        else existing.delete(existing.values().next().value);
      }

      socket.user = dbUser;
      socket.tokenExp = payload.exp; // expiration du JWT (secondes)
      socket.tokenTv = tokenTv;
      next();
    });
  });

  // SÉCURITÉ : balayage périodique — ferme les sockets dont le JWT a EXPIRÉ
  // ou dont la session a été RÉVOQUÉE (token_version), même sans révocation explicite.
  const sessionSweep = setInterval(() => {
    const now = Date.now();
    for (const socket of io.sockets.sockets.values()) {
      if (!socket.user || !socket.user.id) continue;
      if (socket.tokenExp && socket.tokenExp * 1000 < now) {
        try { socket.emit('session_expired'); } catch { /* ignore */ }
        socket.disconnect(true);
        continue;
      }
      try {
        const row = db.prepare('SELECT token_version FROM users WHERE id = ?').get(socket.user.id);
        const curTv = row ? (row.token_version || 0) : 0;
        if (!row || (socket.tokenTv || 0) !== curTv) {
          socket.disconnect(true);
        }
      } catch { /* ignore */ }
    }
  }, 60000);
  if (sessionSweep.unref) sessionSweep.unref();

  // BUDGET D'ÉVÉNEMENTS PAR UTILISATEUR (toutes ses connexions) : seau à jetons de 120,
  // rechargé de 40 / s. Appliqué avant tout handler, donc avant toute requête SQL : les limites
  // propres à chaque événement ne bornaient pas les événements REFUSÉS (contact inexistant…),
  // qu'un compte pouvait envoyer par milliers à la seconde. Au-delà : événement ignoré ; une
  // connexion qui insiste (300 événements ignorés) est fermée.
  const EVENT_BUCKET_CAPACITY = 120;
  const EVENT_REFILL_PER_SEC = 40;
  const DROPS_BEFORE_DISCONNECT = 300;
  const eventBuckets = new Map(); // userId -> { tokens, at }
  const takeEventToken = (userId) => {
    const now = Date.now();
    const bucket = eventBuckets.get(userId) || { tokens: EVENT_BUCKET_CAPACITY, at: now };
    bucket.tokens = Math.min(EVENT_BUCKET_CAPACITY, bucket.tokens + ((now - bucket.at) / 1000) * EVENT_REFILL_PER_SEC);
    bucket.at = now;
    eventBuckets.set(userId, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  };
  const bucketSweep = setInterval(() => {
    // Seau plein depuis plus d'une minute : inutile de le garder
    const now = Date.now();
    for (const [id, b] of eventBuckets) if (now - b.at > 60000) eventBuckets.delete(id);
  }, 60000);
  if (bucketSweep.unref) bucketSweep.unref();
  const lastFloodLog = new Map();
  const SERVER_SIDE_EVENTS = new Set(['disconnect', 'disconnecting', 'error']);

  io.on('connection', (socket) => {
    // ROBUSTESSE : une exception dans un handler d'événement (entrée client malformée,
    // bug) est confinée à CET événement : journalisée puis ignorée. Sinon elle
    // remonterait en uncaughtException, qui arrête désormais le processus
    // (cf. server/index.js) — ce qui offrirait un crash à distance.
    const registerEvent = socket.on.bind(socket);
    let droppedEvents = 0;
    socket.on = (event, handler) => registerEvent(event, (...args) => {
      const uid = socket.user?.id;
      if (uid && !SERVER_SIDE_EVENTS.has(event) && !takeEventToken(uid)) {
        droppedEvents++;
        const now = Date.now();
        if (now - (lastFloodLog.get(uid) || 0) > 60000) {
          lastFloodLog.set(uid, now);
          if (lastFloodLog.size > 10000) lastFloodLog.clear();
          console.warn(`[Socket] Budget d'événements dépassé pour l'utilisateur ${uid} : événements ignorés.`);
        }
        const ack = args[args.length - 1];
        if (typeof ack === 'function') ack({ success: false, error: 'Trop de requêtes.', code: 'rate_limited' });
        if (droppedEvents >= DROPS_BEFORE_DISCONNECT) socket.disconnect(true);
        return;
      }
      const report = (err) => console.error(`[Socket] Erreur dans le handler '${event}' (utilisateur ${socket.user?.id ?? '?'}):`, err);
      try {
        const result = handler(...args);
        if (result && typeof result.catch === 'function') result.catch(report);
      } catch (err) {
        report(err);
      }
    });

    const authUserId = socket.user?.id;
    if (authUserId) {
      socket.join(getUserRoom(authUserId));
      const wasAlreadyOnline = isUserOnline(authUserId);
      addUserSocket(authUserId, socket.id);

      if (disconnectTimers.has(authUserId)) {
        clearTimeout(disconnectTimers.get(authUserId));
        disconnectTimers.delete(authUserId);
      }

      if (!wasAlreadyOnline) {
        try {
          applyStatusOnConnect(authUserId, socket.handshake.auth?.status);
        } catch (err) {
          console.error("[Session] Erreur passage online:", err);
        }
      }
    }

    // Enregistrement des sous-domaines Socket
    registerMessageHandlers(io, socket);
    registerWebRtcHandlers(io, socket);
    registerGameHandlers(io, socket);

    // Déconnexion d'un socket
    socket.on('disconnect', () => {
      const removeResult = removeUserSocket(socket.id);
      if (!removeResult) return;

      const { userId, wasLastSocket } = removeResult;
      if (!wasLastSocket) return;

      // Nettoyer les invitations de jeux en attente liées à cet utilisateur
      for (const [key] of pendingGameInvites.entries()) {
        if (key.startsWith(`${userId}_`) || key.endsWith(`_${userId}`)) {
          pendingGameInvites.delete(key);
        }
      }

      // Période de grâce de 60 secondes avant de passer en 'offline' (adapté au mobile)
      const timer = setTimeout(() => {
        try {
          if (!isUserOnline(userId)) {
            db.prepare('UPDATE users SET status = ? WHERE id = ?').run('offline', userId);
            broadcastStatusToContacts(userId, { id: userId, userId: userId, status: 'offline' });
          }
        } catch (err) { console.error(err); }
        disconnectTimers.delete(userId);
      }, 60000);

      disconnectTimers.set(userId, timer);
    });

    // Options → Connexion : mesure du temps de réponse (aller-retour par la connexion temps réel)
    socket.on('disconnect', () => { diagPingLimits.delete(socket.id); });
    // Limité comme les autres événements (le client en envoie un toutes les 5 s, onglet ouvert)
    socket.on('diag_ping', (ack) => {
      if (typeof ack !== 'function' || !isAllowed(diagPingLimits, socket.id, 20, 10000)) return;
      ack({ t: Date.now() });
    });

    // Déconnexion manuelle explicite (logout)
    socket.on('manual_disconnect', () => {
      const userId = socketToUser.get(socket.id);
      if (!userId) return;

      if (disconnectTimers.has(userId)) {
        clearTimeout(disconnectTimers.get(userId));
        disconnectTimers.delete(userId);
      }

      for (const [key, game] of activeGames.entries()) {
        const players = getGamePlayers(game);
        if (players.includes(userId)) {
          const opponentId = players.find(p => p !== userId);
          if (opponentId && isUserOnline(opponentId)) {
            io.to(getUserRoom(opponentId)).emit('game_quit', { from: userId });
          }
          activeGames.delete(key);
        }
      }

      const removeResult = removeUserSocket(socket.id);
      if (removeResult && removeResult.wasLastSocket) {
        db.prepare('UPDATE users SET status = ? WHERE id = ?').run('offline', userId);
        broadcastStatusToContacts(userId, { id: userId, userId: userId, status: 'offline' });
      }

      // SÉCURITÉ : ne pas laisser une socket authentifiée active mais absente du registre.
      // On la retire de ses rooms et on ferme réellement la connexion.
      try { socket.leave(getUserRoom(userId)); } catch { /* ignore */ }
      socket.disconnect(true);
    });
  });
};
