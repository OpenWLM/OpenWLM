import { stripPlusTags } from '../utils/plusText.js';
import { db } from '../db.js';
import { getUserRoom, isUserOnline } from '../sessionStore.js';
import { canInteract } from '../middleware/auth.js';
import { dispatchPushNotification, countPushSubscriptions } from '../routes/push.js';
import { isAllowed, cleanupWindow } from '../utils/rateWindow.js';

// Accusé de réception de l'appel par un appareil de l'appelé : sans lui, l'appelant n'entend
// pas « ça sonne » (un téléphone en veille garde une connexion « fantôme » pendant ~45 s).
export const CALL_ACK_TIMEOUT_MS = 4000;
// Push d'appel : courte durée de vie (un appel périmé ne doit pas arriver) et urgence haute
const CALL_PUSH_TTL_S = 45;

export const isValidRtcSignal = (signal) => {
  if (typeof signal === 'string') return signal.length > 0 && signal.length <= 65536;
  if (signal && typeof signal === 'object') {
    if (typeof signal.type !== 'string' || !['offer', 'answer', 'ice-candidate'].includes(signal.type)) return false;
    // SÉCURITÉ : borner aussi la taille sérialisée des objets (pas seulement le type)
    try { return JSON.stringify(signal).length <= 65536; } catch { return false; }
  }
  return false;
};

// SÉCURITÉ : rate limiting léger des événements d'appel/signalisation (anti-spam par contact)
const rtcSignalLimits = new Map();
const rtcRateAllowed = (userId, limit, windowMs = 10000) => {
  const now = Date.now();
  const ts = (rtcSignalLimits.get(userId) || []).filter((t) => now - t < windowMs);
  if (ts.length >= limit) return false;
  ts.push(now);
  rtcSignalLimits.set(userId, ts);
  return true;
};

// SÉCURITÉ : purge périodique des compteurs RTC inactifs (évite la croissance mémoire)
const rtcCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [uid, ts] of rtcSignalLimits.entries()) {
    const active = ts.filter((t) => now - t < 10000);
    if (active.length === 0) rtcSignalLimits.delete(uid);
    else rtcSignalLimits.set(uid, active);
  }
}, 60000);
if (rtcCleanupTimer.unref) rtcCleanupTimer.unref();

// ÉTAT DES APPELS EN COURS : userId -> peerId (dans les deux sens) pour détecter « occupé »
// et pour prévenir le pair en cas de déconnexion brutale (coupure réseau).
const activeCalls = new Map();
// Un utilisateur n'est en appel qu'avec un seul pair : on retire d'abord ses anciens mappings
// (sinon un tiers restait « occupé » après un appel écrasé).
const markActive = (a, b) => { clearActive(a); clearActive(b); activeCalls.set(a, b); activeCalls.set(b, a); };
const clearActive = (uid) => {
  const peer = activeCalls.get(uid);
  if (peer !== undefined) {
    activeCalls.delete(uid);
    activeCalls.delete(peer);
  }
  return peer;
};
export const isUserBusy = (userId) => activeCalls.has(userId);

// APPELS EN ATTENTE (sonnerie) : "<appelant>:<appelé>" -> { expires, offre chiffrée, … }.
// L'offre est gardée pour la redonner à un appareil de l'appelé qui se (re)connecte pendant la
// sonnerie (réveil par Push, téléphone sorti de veille).
// SÉCURITÉ : call_accept / call_reject ne sont acceptés que pour un appel réellement
// en attente. Sans cela, n'importe quel contact pouvait émettre call_accept et faire
// passer un utilisateur (et lui-même) en « occupé » sans aucun appel (DoS d'appels),
// ou envoyer de faux call_rejected.
export const PENDING_CALL_TTL_MS = 60 * 1000;
const pendingCalls = new Map();
const pendingKey = (callerId, calleeId) => `${callerId}:${calleeId}`;
const setPending = (callerId, calleeId, call = {}) => {
  pendingCalls.set(pendingKey(callerId, calleeId), { expires: Date.now() + PENDING_CALL_TTL_MS, ringing: false, pushed: false, ...call });
};
const getPending = (callerId, calleeId) => {
  const entry = pendingCalls.get(pendingKey(callerId, calleeId));
  return entry && entry.expires > Date.now() ? entry : null;
};
/** Consomme l'appel en attente caller→callee s'il existe et n'a pas expiré. */
const takePending = (callerId, calleeId) => {
  const key = pendingKey(callerId, calleeId);
  const entry = pendingCalls.get(key);
  pendingCalls.delete(key);
  return entry !== undefined && entry.expires > Date.now();
};
// Dernière socket d'un utilisateur partie : ses appels en attente sont purgés. Pour ceux où
// il était l'APPELANT, l'appelé est prévenu (sinon son écran restait sur « connexion ») et
// une notification d'appel envoyée par Push devient « manqué ».
const clearPendingFor = (io, userId) => {
  for (const [key, entry] of pendingCalls.entries()) {
    const [a, b] = key.split(':').map(Number);
    if (a !== userId && b !== userId) continue;
    pendingCalls.delete(key);
    if (a === userId) {
      if (entry.expires > Date.now()) startCooldown(a, b, CALL_HANGUP_COOLDOWN_MS);
      notifyCallEnded(a, b, entry, 'missed');
      if (isUserOnline(b)) io.to(getUserRoom(b)).emit('call_ended', { caller: a });
    }
  }
};
// Refus récent appelant→appelé : pas de nouvel appel pendant 10 s (anti-harcèlement : le même
// appelant pouvait faire sonner et pusher le contact en boucle, à 10 appels / 10 s).
// Même délai quand l'APPELANT raccroche (ou se déconnecte) pendant la sonnerie : la boucle
// « appeler → raccrocher → rappeler » faisait sonner le téléphone ~30 fois par minute.
const CALL_REJECT_COOLDOWN_MS = 10 * 1000;
// Serveur de test uniquement : valeurs réglables (les tests de remise d'appel enchaînent les
// appels entre les mêmes comptes ; tests/test_call_abuse.js vérifie les vraies valeurs)
const testOverride = (name, fallback) => {
  const raw = process.env[name];
  return process.env.NODE_ENV === 'test' && raw !== undefined && Number.isFinite(Number(raw)) ? Number(raw) : fallback;
};
const CALL_HANGUP_COOLDOWN_MS = testOverride('OPENWLM_TEST_CALL_HANGUP_COOLDOWN_MS', CALL_REJECT_COOLDOWN_MS);
const recentRejects = new Map();
const startCooldown = (callerId, calleeId, ms = CALL_REJECT_COOLDOWN_MS) => {
  if (ms > 0) recentRejects.set(pendingKey(callerId, calleeId), Date.now() + ms);
};
// Appels présentés par paire appelant→appelé (3 / min) et notifications Push d'appel reçues
// par un même appelé, tous appelants confondus (6 / min) : la sonnerie d'un téléphone ne peut
// pas être déclenchée en continu, même en alternant les comptes.
const CALL_PAIR_LIMIT = testOverride('OPENWLM_TEST_CALL_PAIR_LIMIT', 3);
const CALL_PUSH_PER_CALLEE_LIMIT = 6;
const CALL_LIMIT_WINDOW_MS = 60 * 1000;
const callPairLimits = new Map();
const callPushLimits = new Map();
const pendingCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of pendingCalls.entries()) {
    if (entry.expires <= now) pendingCalls.delete(key);
  }
  for (const [key, until] of recentRejects.entries()) {
    if (until <= now) recentRejects.delete(key);
  }
  cleanupWindow(callPairLimits, CALL_LIMIT_WINDOW_MS, now);
  cleanupWindow(callPushLimits, CALL_LIMIT_WINDOW_MS, now);
}, 60000);
if (pendingCleanupTimer.unref) pendingCleanupTimer.unref();

const asId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const callPushPayload = (callerId, callee, entry) => ({
  type: 'call',
  title: `${entry.callerName} — OpenWLM`,
  body: entry.audioOnly ? '📞 Appel audio entrant' : '📹 Appel vidéo entrant',
  l10n: entry.audioOnly ? 'callAudio' : 'callVideo',
  tag: `openwlm-call-${callerId}`,
  senderId: callerId,
  data: { url: `/?chat=${callerId}`, senderId: callerId, type: 'call', callerId, expiresAt: entry.expires }
});

// Fin d'un appel qui avait réveillé l'appelé par Push : la notification qui sonne sur ses
// appareils est remplacée (manqué, pris ou refusé ailleurs) au lieu de rester affichée.
const CALL_END_TEXT = {
  missed: '📵 Appel manqué',
  answered: '📞 Appel pris sur un autre appareil',
  declined: '📵 Appel refusé'
};
const notifyCallEnded = (callerId, calleeId, entry, reason) => {
  if (!entry?.pushed) return;
  dispatchPushNotification(calleeId, {
    type: 'call_cancel',
    reason,
    title: `${entry.callerName} — OpenWLM`,
    body: CALL_END_TEXT[reason],
    l10n: reason === 'missed' ? 'callMissed' : reason === 'answered' ? 'callAnswered' : 'callDeclined',
    tag: `openwlm-call-${callerId}`,
    senderId: callerId,
    data: { url: `/?chat=${callerId}`, senderId: callerId, type: 'call_cancel' }
  }, { TTL: 3600, urgency: 'normal' }).catch(() => { /* ignore */ });
};

/** Un appel sonne-t-il déjà chez cet appelé (venant d'un autre appelant) ? */
const hasOtherIncoming = (calleeId, callerId) => {
  const now = Date.now();
  for (const [key, entry] of pendingCalls.entries()) {
    const [a, b] = key.split(':').map(Number);
    if (b === calleeId && a !== callerId && entry.expires > now) return true;
  }
  return false;
};

/**
 * Présente l'appel à des sockets de l'appelé en exigeant un accusé de réception.
 * Renvoie le nombre d'appareils qui ont confirmé (la sonnerie s'affiche chez eux).
 */
const deliverIncomingCall = (target, callerId, entry) => new Promise((resolve) => {
  target.timeout(CALL_ACK_TIMEOUT_MS).emit('incoming_call', {
    caller: callerId,
    callerName: entry.callerName,
    signal: entry.signal,
    audioOnly: entry.audioOnly,
  }, (_err, responses) => {
    // Diffusion vers une room : tableau des réponses reçues à temps ; socket unique : une valeur
    const list = Array.isArray(responses) ? responses : (responses ? [responses] : []);
    const ok = list.filter((r) => r && r.ok);
    // `foreground: false` : l'interface a bien reçu l'appel mais personne ne la regarde (app
    // Android en arrière-plan dont la connexion survit, onglet caché) : elle ne peut pas sonner.
    // Absent (ancienne interface) : compté comme au premier plan, comportement d'avant.
    resolve({ acks: ok.length, foreground: ok.filter((r) => r.foreground !== false).length });
  });
});

/** L'appelé a confirmé : l'appelant entend « ça sonne » (une seule fois). */
const markRinging = (io, callerId, calleeId) => {
  const entry = getPending(callerId, calleeId);
  if (!entry || entry.ringing) return;
  entry.ringing = true;
  io.to(getUserRoom(callerId)).emit('call_ringing', { target: calleeId });
};

/** Refus d'un appel en attente (bouton de l'appel, ou bouton « Refuser » de la notification). */
export const declinePendingCall = (io, callerId, calleeId) => {
  const entry = getPending(callerId, calleeId);
  if (!takePending(callerId, calleeId)) return false;
  startCooldown(callerId, calleeId);
  io.to(getUserRoom(callerId)).emit('call_rejected', { by: calleeId });
  notifyCallEnded(callerId, calleeId, entry, 'declined');
  return true;
};

export const registerWebRtcHandlers = (io, socket) => {
  const self = socket.user.id;

  // Appareil de l'appelé qui se (re)connecte pendant une sonnerie (ex. ouvert depuis la
  // notification Push d'appel) : l'appel en attente lui est présenté à son tour.
  const redeliverPending = () => {
    for (const [key, entry] of pendingCalls.entries()) {
      const [callerId, calleeId] = key.split(':').map(Number);
      if (calleeId !== self || entry.expires <= Date.now()) continue;
      deliverIncomingCall(socket, callerId, entry).then(({ acks }) => {
        if (acks > 0) markRinging(io, callerId, self);
      });
    }
  };
  redeliverPending();

  // Retour au premier plan SANS reconnexion (page suspendue dont la connexion a survécu) :
  // le client redemande les appels en attente
  socket.on('call_resync', () => {
    if (!rtcRateAllowed(self, 20)) return;
    redeliverPending();
  });

  socket.on('call_request', (data) => {
    const { target, signal, audioOnly } = data || {};
    const targetId = asId(target);
    if (!targetId) return;
    // Débit compté AVANT canInteract (requêtes SQL) : les tentatives refusées comptent aussi
    if (!rtcRateAllowed(self, 10)) return;
    if (!canInteract(self, targetId).allowed) return;

    if (!isValidRtcSignal(signal)) {
      return socket.emit('call_error', { message: 'Signal WebRTC invalide ou trop volumineux.' });
    }

    const online = isUserOnline(targetId);
    // Hors ligne et aucun appareil réveillable par Push : injoignable
    if (!online && countPushSubscriptions(targetId) === 0) {
      return socket.emit('call_unavailable', { target: targetId });
    }
    // En appel, ou un autre appel sonne déjà chez lui : occupé (un seul appel présenté à la fois)
    if (isUserBusy(targetId) || hasOtherIncoming(targetId, self)) {
      return socket.emit('call_busy', { target: targetId });
    }
    // Déjà en train de l'appeler, ou refusé il y a moins de 10 s : pas de nouvelle sonnerie
    // ni de nouveau Push (chaque call_request re-présentait l'appel à tous ses appareils)
    if (getPending(self, targetId) || (recentRejects.get(pendingKey(self, targetId)) || 0) > Date.now()) {
      return socket.emit('call_busy', { target: targetId });
    }

    // Au plus 3 appels présentés par minute à un même contact (les refus ci-dessus ne comptent pas)
    if (!isAllowed(callPairLimits, pendingKey(self, targetId), CALL_PAIR_LIMIT, CALL_LIMIT_WINDOW_MS)) {
      return socket.emit('call_busy', { target: targetId });
    }

    const callerUser = db.prepare('SELECT id, nickname, username FROM users WHERE id = ?').get(self);
    if (!callerUser) return;

    setPending(self, targetId, { callerName: stripPlusTags(callerUser.nickname) || callerUser.username, signal, audioOnly: !!audioOnly });
    const entry = getPending(self, targetId);

    (async () => {
      // 1) Les appareils connectés doivent CONFIRMER la réception (une connexion fantôme ne répond pas)
      const { acks, foreground } = online
        ? await deliverIncomingCall(io.to(getUserRoom(targetId)), self, entry)
        : { acks: 0, foreground: 0 };
      if (acks > 0) markRinging(io, self, targetId);
      // Un appareil regardé affiche l'appel : pas de Push
      if (foreground > 0) return;
      if (!getPending(self, targetId)) return; // raccroché entre-temps

      // 2) Aucun appareil au premier plan : réveil par une notification Push d'appel (plafonnée
      //    par appelé, tous appelants confondus). Aussi quand seule une interface en arrière-plan
      //    a confirmé : sur Android, elle reçoit l'appel mais ne peut pas sonner
      const push = isAllowed(callPushLimits, targetId, CALL_PUSH_PER_CALLEE_LIMIT, CALL_LIMIT_WINDOW_MS)
        ? await dispatchPushNotification(targetId, callPushPayload(self, targetId, entry), { TTL: CALL_PUSH_TTL_S, urgency: 'high' })
        : { sent: 0, failed: 0 };
      const current = getPending(self, targetId);
      if (!current) return;
      current.pushed = current.pushed || push.sent > 0;
      if (current.ringing) return; // l'appelant entend déjà « ça sonne »
      if (!online && !current.pushed) {
        pendingCalls.delete(pendingKey(self, targetId));
        return socket.emit('call_unavailable', { target: targetId });
      }
      // L'appelant patiente : l'appareil sera sonné s'il se reconnecte pendant la sonnerie
      socket.emit('call_waking', { target: targetId, pushed: current.pushed });
    })().catch((err) => console.error('[Calls] Erreur de remise d\'appel :', err));
  });

  socket.on('call_accept', (data) => {
    const targetId = asId(data?.target);
    if (!targetId) return;
    if (!rtcRateAllowed(self, 20)) return;
    if (!canInteract(self, targetId).allowed) return;
    // L'appelé (self) ne peut accepter qu'un appel que targetId lui a réellement envoyé
    const entry = getPending(targetId, self);
    if (!takePending(targetId, self)) return;
    notifyCallEnded(targetId, self, entry, 'answered');

    markActive(self, targetId);
    io.to(getUserRoom(targetId)).emit('call_accepted', { by: self });
  });

  socket.on('call_reject', (data) => {
    const targetId = asId(data?.target);
    if (!targetId) return;
    if (!rtcRateAllowed(self, 20)) return;
    if (!canInteract(self, targetId).allowed) return;
    declinePendingCall(io, targetId, self);
  });

  socket.on('webrtc_signal', (data) => {
    const { target, signal } = data || {};
    const targetId = asId(target);
    if (!targetId) return;
    if (!rtcRateAllowed(self, 100)) return;
    if (!canInteract(self, targetId).allowed) return;

    if (!isValidRtcSignal(signal)) {
      return socket.emit('call_error', { message: 'Signal WebRTC invalide ou trop volumineux.' });
    }
    // Relayé seulement pendant un appel entre eux deux (en cours, ou qui sonne) : sinon un
    // contact pouvait pousser jusqu'à 64 Ko par signal vers tous les appareils de l'autre
    const inCall = activeCalls.get(self) === targetId || getPending(self, targetId) || getPending(targetId, self);
    if (!inCall) return;

    if (isUserOnline(targetId)) {
      io.to(getUserRoom(targetId)).emit('webrtc_signal', {
        signal,
        caller: self,
      });
    }
  });

  socket.on('end_call', (data) => {
    const targetId = asId(data?.target);
    if (!targetId) return;
    if (!canInteract(self, targetId).allowed) {
      // Contact bloqué (ou supprimé) pendant l'appel : raccrocher libère quand même l'état
      // d'appel des deux, sans rien relayer. Sinon ils restaient « occupés » pour tous leurs
      // contacts jusqu'à leur déconnexion.
      if (activeCalls.get(self) === targetId) clearActive(self);
      pendingCalls.delete(pendingKey(self, targetId));
      pendingCalls.delete(pendingKey(targetId, self));
      return;
    }
    // Compteur partagé avec la signalisation : large, raccrocher ne doit jamais être refusé
    if (!rtcRateAllowed(self, 100)) return;

    clearActive(self);
    // L'appelant raccroche pendant la sonnerie : l'appel ne peut plus être accepté. Si l'appelé
    // avait été réveillé par Push, sa notification d'appel devient « Appel manqué ». Délai avant
    // de pouvoir le rappeler (anti-boucle « appeler → raccrocher »).
    const ringing = getPending(self, targetId);
    if (ringing) startCooldown(self, targetId, CALL_HANGUP_COOLDOWN_MS);
    notifyCallEnded(self, targetId, ringing, 'missed');
    pendingCalls.delete(pendingKey(self, targetId));
    pendingCalls.delete(pendingKey(targetId, self));
    if (isUserOnline(targetId)) {
      io.to(getUserRoom(targetId)).emit('call_ended', { caller: self });
    }
  });

  // Coupure brutale (réseau, fermeture d'onglet) : prévenir le pair
  socket.on('disconnect', () => {
    // Différé : le handler de sockets/index.js retire la socket du registre APRÈS celui-ci.
    // Seule la DERNIÈRE socket de l'utilisateur compte : en appel depuis son PC, la socket de
    // son téléphone qui tombe (veille) ne doit pas raccrocher l'appel du PC.
    setImmediate(() => {
      if (isUserOnline(self)) return;
      clearPendingFor(io, self);
      const peer = clearActive(self);
      if (peer !== undefined && isUserOnline(peer)) {
        io.to(getUserRoom(peer)).emit('call_ended', { caller: self });
      }
    });
  });
};
