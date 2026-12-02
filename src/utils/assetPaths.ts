/**
 * Images intégrées utilisées dans un `url(...)` CSS (scène du profil, fond de conversation).
 * Le serveur n'accepte que ces formes (server/middleware/auth.js) ; ce contrôle côté interface
 * couvre en plus les valeurs déjà en base ou venant d'un serveur plus ancien : une valeur
 * comme `/assets/x), url(https://…` ajouterait une ressource externe au style.
 */
const ASSET_IMAGE = '[A-Za-z0-9_-]{1,64}\\.(?:png|jpe?g|gif|webp)';
const SCENE_PATH_RE = new RegExp(`^/assets/scenes/${ASSET_IMAGE}$`);
const BACKGROUND_FILE_RE = new RegExp(`^${ASSET_IMAGE}$`);

/** Valeur `background-image` d'une scène ; `none` si la valeur n'est pas une scène intégrée. */
export const sceneBackground = (scene: unknown): string =>
  typeof scene === 'string' && SCENE_PATH_RE.test(scene) ? `url(${scene})` : 'none';

/** Valeur `background-image` d'un fond de conversation (nom de fichier) ; `none` sinon. */
export const conversationBackground = (file: unknown): string =>
  typeof file === 'string' && BACKGROUND_FILE_RE.test(file) ? `url(/assets/backgrounds/${file})` : 'none';
