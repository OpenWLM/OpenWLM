import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';

/**
 * NOUVELLE VERSION DE L'INTERFACE
 *
 * Une page déjà chargée (onglet, PWA, app Android restée en mémoire) garde son code tant qu'elle
 * n'est pas rechargée, même après un déploiement du serveur : une vieille interface pouvait
 * tourner des jours face à un serveur récent. La page compare son script principal (nom haché
 * par Vite) à celui que sert le serveur :
 * - au retour au premier plan, au rétablissement de la connexion (redémarrage du service), au
 *   retour du réseau, et toutes les 30 min ;
 * - différent → bandeau « Nouvelle version disponible » ;
 * - rechargement automatique seulement quand c'est sans risque (`canAutoReload` : pas d'appel,
 *   d'envoi de fichier, d'enregistrement ni de saisie en cours, clés mémorisées sur l'appareil)
 *   ET que l'utilisateur ne regarde pas la page (en arrière-plan, ou à l'instant du retour).
 */

const CHECK_INTERVAL_MS = 30 * 60 * 1000;
/** Pas plus d'une vérification par minute (visibilitychange + focus + reconnexion arrivent ensemble). */
const MIN_CHECK_GAP_MS = 60 * 1000;
/** Version vers laquelle un rechargement automatique a déjà été tenté (anti-boucle). */
const RELOAD_GUARD_KEY = 'wlm_update_reload_target';

/** Script principal d'une page (chemin), ex. « /assets/index-Dvfpw81Z.js » ; null en développement. */
const mainScriptOf = (doc: Document): string | null => {
  const src = doc.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src');
  if (!src) return null;
  try { return new URL(src, window.location.origin).pathname; } catch { return null; }
};

const fetchServedScript = async (): Promise<string | null> => {
  try {
    const res = await fetch('/', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return null;
    const html = await res.text();
    return mainScriptOf(new DOMParser().parseFromString(html, 'text/html'));
  } catch {
    return null; // hors ligne, serveur en cours de redémarrage : nouvel essai plus tard
  }
};

const readGuard = (): string | null => { try { return sessionStorage.getItem(RELOAD_GUARD_KEY); } catch { return null; } };
const writeGuard = (v: string): void => { try { sessionStorage.setItem(RELOAD_GUARD_KEY, v); } catch { /* ignore */ } };

export interface AppUpdateApi {
  updateAvailable: boolean;
  reloadNow: () => void;
  dismissUpdate: () => void;
}

export function useAppUpdate(options: { socket: Socket | null; canAutoReload: () => boolean }): AppUpdateApi {
  const { socket } = options;
  const canAutoReloadRef = useRef(options.canAutoReload);
  useEffect(() => { canAutoReloadRef.current = options.canAutoReload; });

  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const servedRef = useRef<string | null>(null);
  const lastCheckRef = useRef(0);

  const reloadNow = useCallback(() => {
    if (servedRef.current) writeGuard(servedRef.current);
    window.location.reload();
  }, []);

  /** `userAway` : la page n'est pas regardée (arrière-plan, ou instant du retour au premier plan). */
  const maybeAutoReload = useCallback((userAway: boolean) => {
    const target = servedRef.current;
    if (!target || !userAway || !canAutoReloadRef.current()) return;
    // Déjà tenté vers cette version sans succès (cache intermédiaire…) : bandeau seulement
    if (readGuard() === target) return;
    reloadNow();
  }, [reloadNow]);

  const check = useCallback(async (userAway: boolean, force = false) => {
    const current = mainScriptOf(document);
    if (!current) return; // serveur de développement Vite : rien à comparer
    if (servedRef.current) { maybeAutoReload(userAway); return; }
    const now = Date.now();
    if (!force && now - lastCheckRef.current < MIN_CHECK_GAP_MS) return;
    lastCheckRef.current = now;
    const served = await fetchServedScript();
    if (!served || served === current) return;
    servedRef.current = served;
    setUpdateAvailable(true);
    maybeAutoReload(userAway || document.visibilityState !== 'visible');
  }, [maybeAutoReload]);

  useEffect(() => {
    const onVisibility = () => { void check(true); };
    const onOnline = () => { void check(document.visibilityState !== 'visible', true); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    const interval = setInterval(() => { void check(document.visibilityState !== 'visible'); }, CHECK_INTERVAL_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      clearInterval(interval);
    };
  }, [check]);

  // Connexion rétablie : souvent un redémarrage du service, donc peut-être un déploiement
  useEffect(() => {
    if (!socket) return;
    const onConnect = () => { void check(document.visibilityState !== 'visible', true); };
    socket.on('connect', onConnect);
    return () => { socket.off('connect', onConnect); };
  }, [socket, check]);

  return {
    updateAvailable: updateAvailable && !dismissed,
    reloadNow,
    dismissUpdate: () => setDismissed(true)
  };
}
