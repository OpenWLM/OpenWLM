/**
 * APP ANDROID : quand la notification native sonne déjà, la page ne rejoue pas le son.
 *
 * App en arrière-plan, un message ou un Wizz reçu fait sonner la notification Android (FCM,
 * cf. OpenWLMNotifications.java). La page, elle, jouait aussi son propre son : tout de suite si
 * sa connexion était encore ouverte, ou au retour dans l'app (son mis en attente par la
 * WebView en pause, ou rattrapage des messages manqués) — d'où un second son à l'ouverture.
 *
 * « La notification native sonne » : app Android, jeton FCM enregistré (notifications
 * autorisées) et Firebase configuré sur le serveur. Sinon la page garde ses sons.
 */
import { isNativeApp } from './platform';

let nativePushActive = false;
let lastBackToForeground = 0;

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') lastBackToForeground = Date.now();
  });
}

/** Renseigné par useNativePush : jeton enregistré sur un serveur où FCM est configuré. */
export const setNativePushActive = (active: boolean): void => { nativePushActive = active; };

export const nativeNotificationsRing = (): boolean => nativePushActive && isNativeApp();

const isHidden = (): boolean => typeof document !== 'undefined' && document.visibilityState !== 'visible';

/** Délai après le retour dans l'app pendant lequel le rattrapage concerne des messages déjà notifiés. */
export const RESYNC_AFTER_FOREGROUND_MS = 15_000;

/**
 * Son de message ou de Wizz à ne pas jouer : la notification Android a sonné (ou sonnera) pour
 * ce message — app en arrière-plan, ou rattrapage juste après le retour dans l'app.
 */
export const soundCoveredByNativeNotification = (opts: { catchUp?: boolean } = {}): boolean => {
  if (!nativeNotificationsRing()) return false;
  if (isHidden()) return true;
  return !!opts.catchUp && Date.now() - lastBackToForeground < RESYNC_AFTER_FOREGROUND_MS;
};
