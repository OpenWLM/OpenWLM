import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import axios from 'axios';
import { io, Socket } from 'socket.io-client';
import Auth from './components/Auth';
import './WLM.css';
import { sceneBackground, conversationBackground } from './utils/assetPaths';
import SoundManager from './utils/SoundManager';
import LocalDB from './utils/LocalDB';
import { fetchVault, parsePublicKeyJwk, parseVault } from './utils/vaultAccess';
import { 
  generateKeyPair, 
  encryptPrivateKeyVault, 
  decryptPrivateKeyVault,
  deriveZeroKnowledgeKeys,
  encryptFileBinary,
  decryptCustomEmoticon,
  importPrivateCryptoKey,
  importPrivateKeyForSigning,
  calculatePublicKeyFingerprint,
  formatSafetyNumber,
  decryptFromLocal,
  encryptForLocal,
  type PrivateKeySource
} from './utils/Security';
import E2EEKeyStorage from './utils/E2EEKeyStorage';
import { type EnvelopeStatus } from './utils/MessageEnvelope';
import { useMessageCrypto } from './hooks/useMessageCrypto';
import { useContacts } from './hooks/useContacts';
import { useGames } from './hooks/useGames';
import { useCalls } from './hooks/useCalls';
import { useDialogKeys } from './hooks/useDialogKeys';
import { useWinksAndNudge } from './hooks/useWinksAndNudge';
import { useProfile } from './hooks/useProfile';
import { useNotifications } from './hooks/useNotifications';
import VerifiedContactsStorage, { type VerifiedContactRecord } from './utils/VerifiedContactsStorage';
import WinkPlayer from './components/WinkPlayer';
import VideoCall from './components/VideoCall';
import { type FileDataPayload } from './components/FileTransferCard';
import TransferProgress from './components/TransferProgress';
import { createSpeedMeter, type TransferProgressState } from './utils/transferProgress';
import MorpionGame from './components/MorpionGame';
import CheckersGame from './components/CheckersGame';
import Puissance4Game from './components/Puissance4Game';
import MinesweeperGame from './components/MinesweeperGame';
import CustomEmoticonsModal from './components/CustomEmoticonsModal';
import { SceneModal } from './components/SceneModal';
import { AvatarModal } from './components/AvatarModal';
import { WinksModal } from './components/WinksModal';
import { BgModal } from './components/BgModal';
import { PasswordModal } from './components/PasswordModal';
import { getExistingPushSubscription, closeCallPushNotifications, subscribeToWebPush, unsubscribeFromWebPush } from './utils/PushNotificationManager';
import { AddContactModal } from './components/AddContactModal';
import { FontModal, type FontSettings } from './components/FontModal';
import { AllEmoticonsModal } from './components/AllEmoticonsModal';
import { OptionsModal } from './components/OptionsModal';
import { ContactRoster } from './components/ContactRoster';
import { ChatTabsBar } from './components/ChatTabsBar';
import { ChatToolbar } from './components/ChatToolbar';
import { ChatMessageLog } from './components/ChatMessageLog';
import { ChatWindow } from './components/ChatWindow';
import CustomEmoticonsDB, { type MyEmoticonRecord } from './utils/CustomEmoticonsDB';
import { onInstallAvailabilityChange, promptPWAInstall } from './pwa';
import { isNativeApp, getNativeFcmToken, dismissNativeIncomingCall, resetNativePushToken, setNativeSoundPrefs } from './utils/platform';
import { useNativePush, NATIVE_PUSH_RESET_EVENT, NATIVE_PUSH_SYNC_EVENT } from './hooks/useNativePush';
import { useAppUpdate } from './hooks/useAppUpdate';
import { withTimeout } from './utils/withTimeout';
import { useI18n } from './i18n';
import { formatNickname } from './utils/NicknameFormatter';
import DesktopToastContainer from './components/DesktopToast';
import AeroConfirmDialog from './components/AeroConfirmDialog';
import RosterResizer from './components/RosterResizer';
import FormatPicker from './components/FormatPicker';
import ConversationSearch from './components/ConversationSearch';
import { useConversationSearchShortcut } from './hooks/useConversationSearchShortcut';
import CommandHelper from './components/CommandHelper';
import { useSentHistory } from './hooks/useSentHistory';
import { runChatCommand } from './utils/runChatCommand';
import HelpModal from './components/HelpModal';
import {
  decideNotificationType,
  showSystemNotification,
  getSystemNotificationPermission
} from './utils/NotificationManager';
import { reorderChatTabs, sanitizeOpenChatIds } from './utils/TabUtils';
import { resolveMessageSide } from './utils/MessageIdentity';
import {
  loadConversationBackgrounds,
  setConversationBackground
} from './utils/ConversationBackgrounds';
import {
  type User,
  type Contact,
  type Message,
  type CustomEmoticonPayload,
  SYSTEM_BOT_ID,
  SYSTEM_BOT_CONTACT
} from './types';
import {
  loadOpenChatIds,
  saveOpenChatIds,
  loadActiveChatId,
  saveActiveChatId,
  loadPrivateModes,
  savePrivateModes,
  loadGlobalPrivateMode,
  saveGlobalPrivateMode,
  sanitizeUserForStorage,
  loadPreferredStatus,
  savePreferredStatus,
  isPresenceStatus
} from './utils/profileStorage';
import { useAppPrefs, getAppPrefs, updateAppPrefs, setPresenceForSounds, isSoundAllowed } from './utils/appPrefs';
import { mergeServerHistory, insertByTime, cacheableHistory, withLocalOnly, isLocalOnly } from './utils/historyMerge';
import { systemLine, isSystemLine } from './utils/systemLine';
import { commandSuggestions, isTestContactCommand } from './utils/chatCommands';
import { hasPlusFormatting, renderPlusText, stripPlusTags, visibleLength } from './utils/plusFormat';
import { serverErrorText, serverErrorFromResponse } from './utils/serverError';
import { notify, askConfirm } from './utils/dialogs';
import { detectDeviceLock, protectPrivateKey, unlockPrivateKey, deviceLockFailure, methodName, DEVICE_LOCK_CHANNEL, type DeviceLockMethod, type DeviceLockFailure, type ProtectedKeyBlob } from './utils/DeviceLock';
import DeviceUnlock from './components/DeviceUnlock';
import type { DeviceLockOutcome } from './components/OptionsModal';

axios.defaults.withCredentials = true;

// Icône d'un type de jeu (invitations, barre réduite)
const gameIcon = (gameType?: string) =>
  gameType === 'checkers' ? '⚪' : gameType === 'puissance4' ? '🔴' : gameType === 'minesweeper' ? '💣' : '🎮';

/**
 * INTERFACES (types de domaine partagés, cf. src/types.ts)
 */

/** Taille max. d'un message sur la socket (le serveur borne les trames à 1 Mo). */
const MAX_SOCKET_MESSAGE_CHARS = 900_000;
// Raccourci et identifiant d'émoticône personnalisée reçus d'un contact : même forme que ce
// que le serveur accepte à la création (server/routes/emoticons.js)
const RECEIVED_SHORTCUT_RE = /^[\w\-():;@#!?*~[\]{}]{2,32}$/;
// Un raccourci reçu doit contenir au moins un symbole : « le », « ok » ou « de » remplaceraient
// des mots courants
const RECEIVED_ASSET_ID_RE = /^emo_[0-9a-f-]{36}$/;
/** Délai d'attente de l'accusé du serveur pour une tentative d'envoi. */
const SEND_ACK_TIMEOUT_MS = 15_000;
/** Envoi pendant une reconnexion : attente de la connexion au plus ce délai avant « Non envoyé ». */
const SEND_WAIT_CONNECTION_MS = 30_000;
/** Nouvelles tentatives automatiques après un accusé manquant (même mid : dédupliqué). */
const SEND_AUTO_RETRIES = 1;
/** Contrôle de la connexion au retour au premier plan : réponse attendue en moins de… */
const LIVENESS_TIMEOUT_MS = 3_000;

/**
 * Connexion « muette » (téléphone sorti de veille, changement de réseau) : la connexion temps
 * réel paraît ouverte mais plus rien ne passe, et Socket.IO ne s'en aperçoit qu'au bout de
 * pingInterval + pingTimeout (jusqu'à 85 s). On ferme le transport : Socket.IO se reconnecte
 * aussitôt (même objet socket, mêmes écouteurs).
 */
const forceSocketReconnect = (s: Socket) => {
  console.warn('[Socket] Connexion muette : reconnexion immédiate');
  try { s.io.engine?.close(); } catch { /* déjà fermée */ }
};
/** Clips vocaux : débit d'encodage et durée maximale (≈ 650 Ko une fois chiffrés). */
/** Fichier en cours d'envoi : chiffrement local, téléversement, puis finalisation côté serveur. */
interface FileUpload {
  id: string;
  chatId: number;
  fileName: string;
  phase: 'encrypting' | 'uploading' | 'finishing';
  progress: TransferProgressState | null;
}

const VOICE_CLIP_BITRATE = 32_000;
const VOICE_CLIP_MAX_MS = 90_000;

/** Verdicts pour lesquels un contenu est affiché (les deux derniers avec avertissement). */
// Seuls les messages signés et vérifiés sont affichés ; tout le reste est refusé.
const DISPLAYABLE_AUTH: ReadonlySet<EnvelopeStatus> = new Set<EnvelopeStatus>(['verified']);

/** Clés E2EE de la session : `privateKeyJwk` contient en pratique la CryptoKey non extractible. */
type SessionKeys = { publicKeyJwk: JsonWebKey; privateKeyJwk: PrivateKeySource; privateKey?: CryptoKey; signingKey?: CryptoKey | null };

/** Contenu déchiffré d'un message (champs déjà filtrés par sanitizeDecryptedPayload). */
type DecryptedPayload = {
  type?: string;
  text?: string;
  audio?: string | null;
  style?: Message['style'] | string;
  fileId?: string;
  fileName?: string;
  customEmoticons?: Record<string, CustomEmoticonPayload>;
};

/** Émoticône personnelle : ligne du serveur (snake_case) ou enregistrement local (camelCase). */
type EmoticonRow = {
  id: string;
  shortcut: string;
  keyBase64?: string;
  encrypted_key?: string | null;
  mime_type?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  is_animated?: number;
  isAnimated?: number;
  created_at?: number;
  createdAt?: number;
};


const formatMessageTime = (rawTimestamp: string | number | undefined, fallbackTime?: string): string => {
  if (!rawTimestamp) return fallbackTime || '';
  try {
    let dateStr = String(rawTimestamp).trim();
    if (!dateStr.includes('T') && dateStr.includes(' ')) {
      dateStr = dateStr.replace(' ', 'T') + 'Z';
    } else if (dateStr.includes('T') && !dateStr.endsWith('Z')) {
      dateStr += 'Z';
    }
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return fallbackTime || '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return fallbackTime || '';
  }
};

/**
 * CONSTANTES DE CONFIGURATION
 */

// Libellés traduits par getStatusLabel (t.status.*)
const STATUS_OPTIONS = [
  { id: 'online', color: '#5ec300' },
  { id: 'busy', color: '#ef3100' },
  { id: 'away', color: '#f9a000' },
  { id: 'offline', color: '#a0a0a0' },
];

const EMOTICON_MAP: Record<string, string> = {
  ':)': 'regular_smile.png',
  ':-)': 'regular_smile.png',
  ':D': 'teeth_smile.png',
  ':-D': 'teeth_smile.png',
  ';)': 'wink_smile.png',
  ';-)': 'wink_smile.png',
  ':O': 'omg_smile.png',
  ':-O': 'omg_smile.png',
  ':P': 'tongue_smile.png',
  ':-P': 'tongue_smile.png',
  '(H)': 'shades_smile.png',
  ':@': 'angry_smile.png',
  ':-@': 'angry_smile.png',
  ':S': 'confused_smile.png',
  ':-S': 'confused_smile.png',
  ':$': 'red_smile.png',
  ':-$': 'red_smile.png',
  ':(': 'sad_smile.png',
  ':-(': 'sad_smile.png',
  ":'(": 'cry_smile.png',
  ':|': 'what_smile.png',
  ':-|': 'what_smile.png',
  '(A)': 'angel_smile.png',
  '8o|': 'angry.png',
  '8-|': 'glasses_happy.png',
  '+o(': 'sick.png',
  '<:o)': 'party.png',
  '|-)': 'Sleepy.png',
  '*-)': 'thinking.png',
  ':-#': 'shutup.png',
  ':-*': 'kiss.png',
  '^o)': 'eye-rolling.png',
  '8-)': 'glasses_happy.png',
  '(L)': 'heart.png',
  '(U)': 'broken_heart.png',
  '(M)': 'messenger.png',
  '(@)': 'cat.png',
  '(&)': 'dog.png',
  '(sn)': 'escargot.png',
  '(bah)': 'sheep.png',
  '(S)': 'moon.png',
  '(*)': 'star.png',
  '(#)': 'idk.png',
  '(R)': 'rose.png',
  '({)': 'guy_hug.png',
  '(})': 'girl_hug.png',
  '(K)': 'kiss.png',
  '(F)': 'rose.png',
  '(W)': 'wilted_rose.png',
  '(O)': 'clock.png',
  '(ip)': 'airplane.png',
  '(b)': 'beer_mug.png',
  '(d)': 'bowl.png',
  '(c)': 'coffee.png',
  '(co)': 'computer.png',
  '(e)': 'envelope.png',
  '(f)': 'film.png',
  '(g)': 'present.png',
  '(i)': 'lightbulb.png',
  '(l)': 'Lightning.png',
  '(m)': 'mobile.png',
  '(n)': 'note.png',
  '(p)': 'phone.png',
  '(pi)': 'pizza.png',
  '(pl)': 'plate.png',
  '(r)': 'rain.png',
  '(u)': 'umbrella.png',
};

const EMOTICONS_LIST = (() => {
  const seenFiles = new Set<string>();
  const list: { shortcut: string, file: string }[] = [];
  Object.entries(EMOTICON_MAP).forEach(([shortcut, file]) => {
    if (!seenFiles.has(file)) {
      seenFiles.add(file);
      list.push({ shortcut, file });
    }
  });
  return list;
})();

/* ============================================================================
 * CHAMP DE SAISIE RICHE (émoticônes rendues en image PENDANT la frappe)
 *
 * Le champ est un contentEditable : le texte est la source de vérité, mais un
 * raccourci complété (`:D`, `:)`, `(L)`, émoticônes perso…) est converti en une
 * vraie balise <img> inline. Comme dans les messages, l'image occupe donc sa
 * largeur réelle et pousse le texte (plus de chevauchement), avec le même
 * `vertical-align` que les bulles (`inline-emoticon`).
 *
 * `data-shortcut` sur chaque <img> permet de reconstruire le texte exact pour
 * l'envoi (sérialisation), et de gérer le curseur en "unités texte".
 * ========================================================================== */

interface EmoticonShortcut { shortcut: string; src: string; custom: boolean }
type RichToken = { text: string } | { shortcut: string; src: string; custom: boolean };

const hasShortcutKey = (t: RichToken): t is Extract<RichToken, { shortcut: string }> => 'shortcut' in t;

// Zero-width space : ancre invisible pour le curseur après un saut de ligne
// final (un `\n` en fin de nœud texte se comporte mal dans un contentEditable).
// Il est retiré de toute sérialisation, donc jamais envoyé.
const RICH_ZWSP = '\u200B';
const stripRichZwsp = (s: string) => s.split(RICH_ZWSP).join('');

function buildRichTokens(text: string, shortcuts: EmoticonShortcut[]): RichToken[] {
  const tokens: RichToken[] = [];
  let buffer = '';
  let i = 0;
  while (i < text.length) {
    let matched: EmoticonShortcut | null = null;
    for (const s of shortcuts) {
      if (s.shortcut && text.startsWith(s.shortcut, i)) { matched = s; break; }
    }
    if (matched) {
      if (buffer) { tokens.push({ text: buffer }); buffer = ''; }
      tokens.push({ shortcut: matched.shortcut, src: matched.src, custom: matched.custom });
      i += matched.shortcut.length;
    } else {
      buffer += text[i];
      i += 1;
    }
  }
  if (buffer) tokens.push({ text: buffer });
  return tokens;
}

/** Longueur d'un nœud en "unités texte" (une image vaut son raccourci, un <br> vaut 1). */
function richNodeLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return stripRichZwsp(node.nodeValue || '').length;
  if (node.nodeName === 'IMG') return (node as HTMLElement).getAttribute('data-shortcut')?.length || 0;
  if (node.nodeName === 'BR') return 1;
  let len = 0;
  node.childNodes.forEach((c) => { len += richNodeLength(c); });
  return len;
}

/** Texte brut (raccourcis) correspondant au contenu du champ. */
function serializeRich(root: Node): string {
  let out = '';
  root.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) out += stripRichZwsp(node.nodeValue || '');
    else if (node.nodeName === 'IMG') out += (node as HTMLElement).getAttribute('data-shortcut') || '';
    else if (node.nodeName === 'BR') out += '\n';
    else if (node.nodeName === 'DIV' || node.nodeName === 'P') {
      const inner = serializeRich(node);
      if (out && !out.endsWith('\n')) out += '\n';
      out += inner;
    } else out += serializeRich(node);
  });
  return out;
}

/** Position du curseur, exprimée en unités texte. */
function getRichCaretOffset(root: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return serializeRich(root).length;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return serializeRich(root).length;
  let offset = 0;
  let found = false;
  const walk = (node: Node) => {
    if (found) return;
    if (node === range.startContainer) {
      if (node.nodeType === Node.TEXT_NODE) { offset += stripRichZwsp((node.nodeValue || '').slice(0, range.startOffset)).length; }
      else if (node.nodeName === 'IMG' || node.nodeName === 'BR') { /* reste sur l'offset courant */ }
      else {
        let acc = 0;
        for (let i = 0; i < range.startOffset && i < node.childNodes.length; i++) acc += richNodeLength(node.childNodes[i]);
        offset += acc;
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE || node.nodeName === 'IMG' || node.nodeName === 'BR') {
      offset += richNodeLength(node);
      return;
    }
    node.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  return offset;
}

/** Place le curseur à une position exprimée en unités texte. */
function setRichCaretOffset(root: HTMLElement, offset: number): void {
  const range = document.createRange();
  let acc = 0;
  let placed = false;
  const walk = (node: Node) => {
    if (placed) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.nodeValue || '';
      const len = stripRichZwsp(value).length;
      if (offset <= acc + len) {
        const target = offset - acc;
        let idx = 0;
        let count = 0;
        if (target > 0) {
          while (idx < value.length) {
            if (value[idx] !== RICH_ZWSP) { count += 1; if (count === target) { idx += 1; break; } }
            idx += 1;
          }
        }
        range.setStart(node, idx);
        placed = true;
        return;
      }
      acc += len;
      return;
    }
    if (node.nodeName === 'IMG') {
      const len = richNodeLength(node);
      if (offset <= acc + len) { range.setStartAfter(node); placed = true; return; }
      acc += len;
      return;
    }
    if (node.nodeName === 'BR') { acc += 1; return; }
    node.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  if (!placed) { range.selectNodeContents(root); range.collapse(false); }
  else range.collapse(true);
  const sel = window.getSelection();
  if (sel) { sel.removeAllRanges(); sel.addRange(range); }
}

function createRichEmoticonImg(shortcut: string, src: string, custom: boolean): HTMLImageElement {
  const img = document.createElement('img');
  img.src = src;
  img.setAttribute('data-shortcut', shortcut);
  img.setAttribute('alt', shortcut);
  img.setAttribute('title', shortcut);
  img.className = custom ? 'custom-emoticon custom-emoticon-inline' : 'inline-emoticon';
  img.draggable = false;
  return img;
}

function renderRichTokens(root: HTMLElement, tokens: RichToken[]): void {
  const frag = document.createDocumentFragment();
  let endsWithNewline = false;
  for (const t of tokens) {
    if (hasShortcutKey(t)) {
      frag.appendChild(createRichEmoticonImg(t.shortcut, t.src, t.custom));
      endsWithNewline = false;
    } else if (t.text) {
      frag.appendChild(document.createTextNode(t.text));
      endsWithNewline = t.text.endsWith('\n');
    }
  }
  // Ancre invisible pour le curseur si le texte se termine par un saut de ligne.
  if (endsWithNewline) frag.appendChild(document.createTextNode(RICH_ZWSP));
  root.replaceChildren(frag);
}

/**
 * CLIENT DE BUREAU (Electron) — conversation détachée en fenêtre séparée.
 * Le processus principal ouvre une conversation détachée via le bridge preload
 * (window.openwlmDesktop) en chargeant la SPA avec ?detached=<id>.
 */
declare global {
  interface Window {
    openwlmDesktop?: {
      isDesktop: boolean;
      openConversation: (contactId: number) => void;
    };
  }
}

/** Id de contact à afficher seul (fenêtre de conversation détachée), ou 0 sinon. */
const DETACHED_CHAT_ID: number = (() => {
  try {
    const m = /[?&]detached=(\d+)/.exec(window.location.search);
    const id = m ? Number(m[1]) : 0;
    return Number.isInteger(id) && id > 0 ? id : 0;
  } catch {
    return 0;
  }
})();

/** Vrai si on tourne dans la coquille de bureau (bridge preload présent). */
const IS_DESKTOP: boolean = typeof window !== 'undefined' && !!window.openwlmDesktop?.isDesktop;

/**
 * COMPOSANTS AUXILIAIRES
 */

const App: React.FC = () => {
  const { t, language } = useI18n();

  const getStatusLabel = (id: string) => {
    switch (id) {
      case 'online': return t.status.online;
      case 'busy': return t.status.busy;
      case 'away': return t.status.away;
      case 'offline': return t.status.offline;
      default: return id;
    }
  };

  // --- ÉTAT UTILISATEUR & AUTHENTIFICATION ---
  const [user, setUser] = useState<User | null>(null);
  const [isAuthInitializing, setIsAuthInitializing] = useState<boolean>(true);
  const [isDeviceRemembered, setIsDeviceRemembered] = useState<boolean>(false);
  const [persistenceNotice, setPersistenceNotice] = useState<string | null>(null);
  // Clés mémorisées scellées par l'appareil (Windows Hello, Touch ID, empreinte / code Android,
  // cf. DeviceLock.ts) : session serveur confirmée, clé privée à déverrouiller avant d'entrer
  const [lockedSession, setLockedSession] = useState<{ serverUser: User; token: string; protectedKey: ProtectedKeyBlob } | null>(null);
  // Les clés de CETTE session viennent d'un enregistrement scellé (re-verrouillage possible)
  const [deviceLockActive, setDeviceLockActive] = useState(false);
  const [deviceLockMethod, setDeviceLockMethod] = useState<DeviceLockMethod | null>(null);
  useEffect(() => {
    let cancelled = false;
    detectDeviceLock().then((m) => { if (!cancelled) setDeviceLockMethod(m); });
    return () => { cancelled = true; };
  }, []);

  // Appareil mémorisé : le serveur prolonge la session (30 jours glissants) à chaque appel de
  // /api/user/me sur un jeton de plus de 12 h. Un appel par heure suffit pour une app restée ouverte.
  const userId = user?.id;
  useEffect(() => {
    if (!userId || !isDeviceRemembered) return;
    const timer = window.setInterval(() => {
      axios.get('/api/user/me').catch(() => { /* hors ligne : nouvel essai à l'heure suivante */ });
    }, 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [userId, isDeviceRemembered]);

  // --- ÉTAT SOCKET & NAVIGATION ---
  const [socket, setSocket] = useState<Socket | null>(null);
  const socketRef = useRef<Socket | null>(null);
  useEffect(() => { socketRef.current = socket; }, [socket]);
  // En fenêtre détachée, on force l'unique conversation demandée (sans toucher
  // aux onglets enregistrés de la fenêtre principale).
  const [openChatIds, setOpenChatIds] = useState<number[]>(
    DETACHED_CHAT_ID ? () => [DETACHED_CHAT_ID] : loadOpenChatIds
  );
  const [activeChatId, setActiveChatId] = useState<number>(
    DETACHED_CHAT_ID ? () => DETACHED_CHAT_ID : loadActiveChatId
  );
  const activeChatIdRef = useRef(activeChatId);
  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  // --- ÉTAT DE VÉRIFICATION LOCALE DE SÉCURITÉ (PAR APPAREIL / NAVIGATEUR) ---
  // Stocké dans le coffre-fort d'appareil local IndexedDB ('WLM_DeviceVault_v1')
  const [verifiedContacts, setVerifiedContacts] = useState<Record<number, VerifiedContactRecord>>({});

  // Par compte : chargées une fois le compte connu, vidées à la déconnexion
  const verifiedUserId = user?.id ?? null;
  useEffect(() => {
    let isMounted = true;
    VerifiedContactsStorage.setUser(verifiedUserId);
    CustomEmoticonsDB.setOwner(verifiedUserId);
    // Déconnexion : la page est rechargée (purgeLocalSession), l'état repart vide
    if (verifiedUserId === null) return;
    const initVerifiedContacts = async () => {
      try {
        await VerifiedContactsStorage.migrateFromLocalStorage();
        const records = await VerifiedContactsStorage.getAll();
        if (isMounted) {
          setVerifiedContacts(records);
        }
      } catch (err) {
        console.warn('[VerifiedContacts] Échec initialisation:', err);
      }
    };
    initVerifiedContacts();
    return () => { isMounted = false; };
  }, [verifiedUserId]);

  // Alerte si la clé d'un contact a changé par rapport à l'empreinte connue
  const [keyAlertContactId, setKeyAlertContactId] = useState<number | null>(null);
  const [showSafetyModal, setShowSafetyModal] = useState<boolean>(false);
  const [safetyModalContactId, setSafetyModalContactId] = useState<number | null>(null);
  const [activeFingerprint, setActiveFingerprint] = useState<string>('');
  const [myFingerprint, setMyFingerprint] = useState<string>('');

  // --- ÉTAT DU GLISSER-DÉPOSER DES ONGLETS DE DISCUSSION ---
  const [draggedTabId, setDraggedTabId] = useState<number | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<number | null>(null);
  const [dropPosition, setDropPosition] = useState<'left' | 'right' | null>(null);

  // --- SUPPORT PWA (INSTALLATION) ---
  const [canInstallPWA, setCanInstallPWA] = useState(false);
  useEffect(() => {
    const unsub = onInstallAvailabilityChange(setCanInstallPWA);
    return unsub;
  }, []);

  // --- ÉTAT DES MODALES & MENUS ---
  const [showAddContactModal, setShowAddContactModal] = useState(false);
  const [showSceneModal, setShowSceneModal] = useState(false);
  const [showAvatarModal, setShowAvatarModal] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showResetE2EModal, setShowResetE2EModal] = useState(false);
  const [resetE2EPassword, setResetE2EPassword] = useState('');
  const [resetE2EError, setResetE2EError] = useState<string | null>(null);
  const [isResettingE2E, setIsResettingE2E] = useState(false);
  const [showBgModal, setShowBgModal] = useState(false);
  const [showStatusMenu, setShowStatusMenu] = useState(false);
  const [showWinksModal, setShowWinksModal] = useState(false);
  const [showEmoticonMenu, setShowEmoticonMenu] = useState(false);
  const [showAllEmoticonsModal, setShowAllEmoticonsModal] = useState(false);
  const [showFontModal, setShowFontModal] = useState(false);
  const [showOptionsModal, setShowOptionsModal] = useState(false);
  const [confirmSignOutOthers, setConfirmSignOutOthers] = useState(false);
  const [showCustomEmoticonsModal, setShowCustomEmoticonsModal] = useState(false);
  const [myCustomEmoticons, setMyCustomEmoticons] = useState<MyEmoticonRecord[]>([]);
  const [customEmoticonsMap, setCustomEmoticonsMap] = useState<Record<string, {
    assetId: string;
    url: string;
    shortcut: string;
    isAnimated?: number;
    width?: number;
    height?: number;
  }>>({});
  const myCustomShortcutsRef = useRef<Set<string>>(new Set());
  // Émoticônes personnalisées REÇUES, par expéditeur : elles ne s'appliquent qu'à ses messages
  // (un contact ne peut plus changer le rendu des autres conversations)
  const [receivedEmoticons, setReceivedEmoticons] = useState<Record<number, Record<string, {
    assetId: string;
    url: string;
    shortcut: string;
    isAnimated?: number;
    width?: number;
    height?: number;
  }>>>({});

  // --- ÉTAT DU COLLAGE DE CAPTURE D'ÉCRAN ---
  const [pastedImage, setPastedImage] = useState<{ file: File; previewUrl: string } | null>(null);
  // Fichiers en cours d'envoi (chiffrement puis téléversement) : affichés avec leur progression
  const [fileUploads, setFileUploads] = useState<FileUpload[]>([]);
  const uploadAbortRef = useRef(new Map<string, AbortController>());
  const isSubmittingPasteRef = useRef(false);

  // --- RÉFÉRENCES ---
  
  // Champ de saisie riche (contentEditable) : émoticônes rendues pendant la frappe
  const chatInputRef = useRef<HTMLDivElement>(null);

  // Fermer le menu émoticônes lors d'un clic / toucher à l'extérieur
  const emoticonContainerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showEmoticonMenu) return;
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (emoticonContainerRef.current && !emoticonContainerRef.current.contains(e.target as Node)) {
        setShowEmoticonMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [showEmoticonMenu]);


  /**
   * BASCULER LE MODE PRIVÉ (AVEC NOTIFICATION)
   */
  const togglePrivateMode = (chatId: number) => {
    if (chatId === SYSTEM_BOT_ID) {
      notify(t.notices.botLocalOnly);
      return;
    }
    const activeContact = contacts.find(c => c.id === chatId);
    if (activeContact?.global_private === 1) {
      notify(t.notices.privateForcedByContact);
      return;
    }
    if (globalPrivateMode) {
      notify(t.chat.privateModeGlobalAlert);
      return;
    }
    if (activeContact?.their_private === 1 && !isPrivateMode[chatId]) {
      notify(t.notices.privateForcedForConversation);
      return;
    }
    const newState = !isPrivateMode[chatId];
    setIsPrivateMode(prev => ({ ...prev, [chatId]: newState }));
    // eslint-disable-next-line react-hooks/purity -- appelé dans un gestionnaire de clic, pas pendant le rendu
    privacyToggledAtRef.current[chatId] = Date.now();
    // Le contact peut garder la conversation privée de son côté
    const stillPrivate = newState || activeContact?.their_private === 1;

    // Notification système locale
    const systemMsg = systemLine(
      newState ? t.notices.privateYouOn : !stillPrivate ? t.notices.privateYouOff : t.notices.privateYouOffContactKeeps,
      { senderId: 0, receiverId: chatId }
    );
    setMessages(prev => ({ ...prev, [chatId]: [...(prev[chatId] || []), systemMsg] }));

    // Envoyer au destinataire
    if (socket) {
      socket.emit('toggle_private_mode', {
        senderId: user?.id,
        receiverId: chatId,
        isPrivate: newState,
        senderNickname: myNickname
      });
    }
  };

  // --- ÉTAT DES INTERACTIONS (Enregistrement vocal) ---
  const [isRecording, setIsRecording] = useState(false);
  const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(null);
  const cancelRecordingRef = useRef(false);

  // --- ÉTAT DES MESSAGES & CONVERSATIONS ---
  const [messages, setMessages] = useState<Record<number, Message[]>>({});
  // Conversations dont le serveur a encore des messages plus anciens que ceux affichés
  const [historyHasMore, setHistoryHasMore] = useState<Record<number, boolean>>({});
  // Messages non lus par conversation : onglet qui clignote, contact mis en avant, titre de la page
  const [unreadCounts, setUnreadCounts] = useState<Record<number, number>>({});

  // Messages courants lisibles hors rendu (fusion de l'historique avant écriture du cache local)
  const messagesRef = useRef(messages);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  const [inputText, setInputText] = useState('');
  // Brouillons non envoyés, un par conversation (le champ de saisie est partagé entre onglets)
  const draftsRef = useRef<Record<number, string>>({});
  const [showHelp, setShowHelp] = useState(false);
  const sentHistory = useSentHistory();
  const { searchChatId, closeSearch } = useConversationSearchShortcut(activeChatIdRef);

  // Conversation à laquelle appartient le contenu actuel du champ (null = ne pas sauvegarder)
  const draftChatIdRef = useRef<number | null>(activeChatId);
  const inputTextRef = useRef(inputText);
  const [isGroupOpen, setIsGroupOpen] = useState(true);
  const [isOfflineGroupOpen, setIsOfflineGroupOpen] = useState(true);
  const [isServicesGroupOpen, setIsServicesGroupOpen] = useState(true);
  const [conversationBackgrounds, setConversationBackgrounds] = useState<Record<number, string>>(loadConversationBackgrounds);
  const [isPrivateMode, setIsPrivateMode] = useState<Record<number, boolean>>(loadPrivateModes);
  
  const [globalPrivateMode, setGlobalPrivateMode] = useState(() => {
    if (user && user.global_private !== undefined) return user.global_private === 1;
    return loadGlobalPrivateMode();
  });

  // Sauvegarde persistante du mode privé global
  useEffect(() => {
    saveGlobalPrivateMode(globalPrivateMode);
  }, [globalPrivateMode]);

  // Horodatage du dernier basculement local par conversation : évite qu'un
  // rafraîchissement des contacts parti AVANT l'écriture serveur n'annule le clic.
  const privacyToggledAtRef = useRef<Record<number, number>>({});

  // Sauvegarde persistante du mode privé
  useEffect(() => {
    savePrivateModes(isPrivateMode);
  }, [isPrivateMode]);

  const isPrivateModeRef = useRef(isPrivateMode);
  useEffect(() => { isPrivateModeRef.current = isPrivateMode; }, [isPrivateMode]);
  

  // --- ÉTAT DE LA SÉCURITÉ (E2E) ---
  const [publicKeysCache, setPublicKeysCache] = useState<Record<number, JsonWebKey>>({});
  const [myKeys, setMyKeys] = useState<SessionKeys | null>(null);
  const myKeysRef = useRef<SessionKeys | null>(null);
  useEffect(() => { myKeysRef.current = myKeys; }, [myKeys]);

  // ---- MESSAGES SIGNÉS (enveloppe v2) ----------------------------------------------
  // Référence toujours à jour vers getPublicKey (défini plus bas) : les handlers socket
  // sont enregistrés une seule fois et ne doivent pas capturer un cache figé.
  const getPublicKeyRef = useRef<(contactId: number, forceRefresh?: boolean) => Promise<JsonWebKey | null | undefined>>(async () => null);

  // Primitive E2EE (scellement, authentification, anti-rejeu, anti-rétrogradation).
  // Extraites dans un hook dédié ; les références sont injectées pour rester à jour.
  const {
    seenMidsRef,
    authenticateIncoming,
    sealForContact
  } = useMessageCrypto({
    myKeysRef,
    getPublicKeyRef,
    userId: user?.id,
    signingKeyMissingMessage: t.chat.signingKeyMissing
  });

  // Calcul automatique de ma propre empreinte locale de sécurité dès chargement des clés
  useEffect(() => {
    if (myKeys?.publicKeyJwk) {
      calculatePublicKeyFingerprint(myKeys.publicKeyJwk)
        .then(fp => setMyFingerprint(fp))
        .catch(console.error);
    }
  }, [myKeys]);

  // --- CONFIGURATION DE LA POLICE ---
  const [fontSettings, setFontSettings] = useState<FontSettings>({
    family: 'Segoe UI',
    weight: 'bold',
    style: 'normal',
    color: '#0000FF',
    size: '10',
    strikeout: false,
    underline: false
  });

  // --- AUTRES RÉFÉRENCES ---
  const chatEndRef = useRef<HTMLDivElement>(null);
  const loadingChatsRef = useRef<Set<number>>(new Set());
  // Messages purement locaux (privés) enregistrés dans la copie locale depuis sa dernière
  // réécriture complète : la réécriture suivante les reprend, même s'ils ne sont pas encore
  // dans la liste affichée (reçus pendant le chargement d'une conversation)
  const recentLocalSavesRef = useRef<Map<number, Message[]>>(new Map());
  const saveToLocalCopy = (chatId: number, msg: Message) => {
    if (!myKeysRef.current || !getAppPrefs().messages.keepLocalHistory) return;
    if (isLocalOnly(msg)) {
      const list = recentLocalSavesRef.current.get(chatId) || [];
      recentLocalSavesRef.current.set(chatId, [...list, msg]);
    }
    LocalDB.saveMessage(`${user?.id}_${chatId}`, msg, myKeysRef.current.publicKeyJwk).catch(console.error);
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [contactEmail, setContactEmail] = useState('');

  // Domaine contacts (roster, invitations, menu contextuel) — extrait dans un hook dédié.
  const {
    contacts,
    setContacts,
    contactsRef,
    pendingInvites,
    searchQuery,
    setSearchQuery,
    contextMenu,
    setContextMenu,
    clearConfirmContactId,
    setClearConfirmContactId,
    clearNotice,
    setClearNotice,
    refreshData,
    handleBlockContact,
    handleDeleteContact,
    handleClearHistory,
    performClearHistory,
    handleContextMenu,
    handleInvite,
    handleAcceptInvite,
    handleDeclineInvite
  } = useContacts({
    user,
    setPublicKeysCache,
    setMessages,
    activeChatId,
    setActiveChatId,
    setOpenChatIds,
    setConversationBackgrounds,
    contactEmail,
    setContactEmail,
    setShowAddContactModal,
    clearHistoryErrorText: t.roster.clearHistoryError
  });

  // MODE PRIVÉ PAR CONVERSATION : l'état persisté côté serveur (renvoyé avec la liste
  // des contacts, rafraîchie au chargement puis périodiquement) fait autorité. On
  // resynchronise ainsi après une reconnexion sans dépendre des événements en direct.
  useEffect(() => {
    setIsPrivateMode(prev => {
      let changed = false;
      const next = { ...prev };
      const now = Date.now();
      contacts.forEach(c => {
        if (c.my_private === undefined) return;
        if (now - (privacyToggledAtRef.current[c.id] || 0) < 5000) return;
        const v = c.my_private === 1;
        if (!!prev[c.id] !== v) { next[c.id] = v; changed = true; }
      });
      return changed ? next : prev;
    });
  }, [contacts]);

  // Mode privé EFFECTIF par conversation (même règle que le serveur) : mon mode global,
  // celui du contact, ma préférence de conversation ou la sienne.
  const effectivePrivateModes = useMemo(() => {
    const map: Record<number, boolean> = { ...isPrivateMode };
    contacts.forEach(c => {
      map[c.id] = globalPrivateMode || !!isPrivateMode[c.id] || c.global_private === 1 || c.their_private === 1;
    });
    return map;
  // eslint-disable-next-line react-hooks/preserve-manual-memoization -- useMemo conservé tel quel ; le compilateur React se contente de ne pas l'optimiser
  }, [contacts, isPrivateMode, globalPrivateMode]);

  // Domaine jeux (partie active, invitations, reprise) — extrait dans un hook dédié.
  const {
    activeGame,
    setActiveGame,
    incomingGameInvite,
    setIncomingGameInvite,
    outgoingGameInvite,
    setOutgoingGameInvite,
    resumableGames,
    showGamesMenu,
    setShowGamesMenu,
    isGameMinimized,
    setIsGameMinimized,
    gameSummary,
    setGameSummary,
    refreshResumableGames,
    handleGameClose,
    handleGameMinimize,
    handleGameStateChange,
    handleInviteGame,
    handleAcceptGameInvite,
    handleDeclineGameInvite,
    handleCancelOutgoingInvite,
    handleQuitActiveGame
  } = useGames({
    socket,
    user,
    activeChatId,
    contacts,
    setMessages
  });

  // Domaine appels (WebRTC) — extrait dans un hook dédié.
  const {
    activeCallId,
    setActiveCallId,
    isReceivingCall,
    setIsReceivingCall,
    callSignal,
    setCallSignal,
    isAudioOnly,
    setIsAudioOnly,
    handleStartCall,
    handleEndCall
  } = useCalls({ user, activeChatId });

  // Domaine profil (identité, auto-absence, sécurité du compte) — hook dédié.
  const {
    myStatus,
    setMyStatus,
    myPSM,
    setMyPSM,
    myNickname,
    setMyNickname,
    myAvatar,
    setMyAvatar,
    myScene,
    setMyScene,
    isEditingNickname,
    setIsEditingNickname,
    isEditingPSM,
    setIsEditingPSM,
    awayTimeout,
    setAwayTimeout,
    enableAutoAway,
    setEnableAutoAway,
    systemIdleEnabled,
    systemIdleRunning,
    systemIdleStartFailed,
    systemIdleSupport,
    enableSystemIdle,
    disableSystemIdle,
    syncProfile,
    handleChangePassword,
    handleForgetDevice
  } = useProfile({
    user,
    setUser,
    setIsDeviceRemembered,
    setPersistenceNotice,
    forgetDeviceSuccessText: t.auth.forgetDeviceSuccess
  });

  // Traductions courantes lisibles depuis les handlers socket (enregistrés une fois par session)
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);

  // Statut courant lisible hors rendu (handshake socket à la reconnexion)
  const myStatusLiveRef = useRef(myStatus);
  useEffect(() => {
    myStatusLiveRef.current = myStatus;
    setPresenceForSounds(myStatus); // Options → Sons : « couper les sons en Occupé »
  }, [myStatus]);

  // Préférences locales (Options → Disposition, Messages, Sons)
  const appPrefs = useAppPrefs();

  // Fenêtres et menu accessibles au clavier : Échap ferme, Tab reste à l'intérieur
  const safetyModalRef = useRef<HTMLDivElement>(null);
  const resetModalRef = useRef<HTMLDivElement>(null);
  const statusMenuRef = useRef<HTMLDivElement>(null);
  const closeSafetyModal = useCallback(() => setShowSafetyModal(false), []);
  const closeResetModal = useCallback(() => { if (!isResettingE2E) setShowResetE2EModal(false); }, [isResettingE2E]);
  const closeStatusMenu = useCallback(() => setShowStatusMenu(false), []);
  useDialogKeys(showSafetyModal, closeSafetyModal, safetyModalRef);
  useDialogKeys(showResetE2EModal, closeResetModal, resetModalRef);
  useDialogKeys(showStatusMenu, closeStatusMenu, statusMenuRef);
  /** Menu : flèches pour se déplacer, Entrée ou Espace pour choisir. */
  const menuKeyNav = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
      items[next]?.focus();
    } else if ((e.key === 'Enter' || e.key === ' ') && index >= 0) {
      e.preventDefault();
      items[index].click();
    }
  };

  // Sons des notifications de l'app Android (message, Wizz) alignés sur Options → Sons et le statut
  useEffect(() => {
    setNativeSoundPrefs({ message: isSoundAllowed('message'), nudge: isSoundAllowed('nudge') });
  }, [appPrefs.sounds, myStatus]);

  // Conversation affichée ET fenêtre au premier plan : ses messages sont lus. `focusTick`
  // relance l'accusé de lecture au retour au premier plan.
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const markRead = () => {
      const id = activeChatIdRef.current;
      if (!id || document.visibilityState !== 'visible' || !document.hasFocus()) return;
      setUnreadCounts(prev => { if (!prev[id]) return prev; const next = { ...prev }; delete next[id]; return next; });
    };
    const onForeground = () => { markRead(); setFocusTick(n => n + 1); };
    markRead();
    window.addEventListener('focus', onForeground);
    document.addEventListener('visibilitychange', onForeground);
    return () => {
      window.removeEventListener('focus', onForeground);
      document.removeEventListener('visibilitychange', onForeground);
    };
  }, [activeChatId]);

  // Titre de la page : nombre de messages non lus, comme une fenêtre qui clignote
  useEffect(() => {
    const total = Object.values(unreadCounts).reduce((n, c) => n + c, 0);
    document.title = total > 0 ? `(${total}) OpenWLM` : 'OpenWLM';
  }, [unreadCounts]);

  // Domaine clins d'œil & Wizz — extrait dans un hook dédié.
  const {
    activeWink,
    setActiveWink,
    winkCounter,
    setWinkCounter,
    isNudging,
    setIsNudging,
    handleSendWink,
    handleNudge,
    handleWinkFinish
  } = useWinksAndNudge({
    socket,
    user,
    activeChatId,
    myNickname,
    myKeys,
    getPublicKey: (id, force) => getPublicKeyRef.current(id, force),
    sealForContact,
    globalPrivateMode,
    isPrivateMode,
    setMessages,
    setShowWinksModal,
    winkNotSentNetworkText: t.chat.winkNotSentNetwork,
    winkNotSentOfflineText: t.chat.winkNotSentOffline
  });

  // Domaine notifications (toasts, notifications système, Web Push) — hook dédié.
  const {
    enableDesktopToasts,
    setEnableDesktopToasts,
    toasts,
    addToast,
    dismissToast,
    handleToastOpenChat,
    clearChatAlerts,
    systemPermission,
    prepromptDismissed,
    setPrepromptDismissed,
    permissionAttempted,
    testAlertFeedback,
    pushStatus,
    pushTestFeedback,
    handleRequestPermission,
    handleTestAlert,
    handleTestPush
  } = useNotifications({
    user,
    showOptionsModal,
    setOpenChatIds,
    setActiveChatId
  });
  // Lu par les gestionnaires Socket.IO (installés une fois) : toujours la dernière version
  const clearChatAlertsRef = useRef(clearChatAlerts);
  useEffect(() => { clearChatAlertsRef.current = clearChatAlerts; }, [clearChatAlerts]);

  // Édition en place du pseudo et du message perso : mêmes limites que les Options et le
  // serveur (50 / 150 caractères visibles) ; trop long → message et retour à la valeur enregistrée
  // Valeur au début de l'édition (focus du champ), rétablie si la saisie est trop longue
  const nicknameBeforeEditRef = useRef('');
  const psmBeforeEditRef = useRef('');
  const commitNickname = () => {
    setIsEditingNickname(false);
    if (visibleLength(myNickname) > 50) {
      notify(t.extras.nickTooLong, { icon: '⚠️' });
      setMyNickname(nicknameBeforeEditRef.current);
      return;
    }
    syncProfile({ nickname: myNickname });
  };
  const commitPSM = () => {
    setIsEditingPSM(false);
    if (visibleLength(myPSM) > 150) {
      notify(t.extras.psmTooLong, { icon: '⚠️' });
      setMyPSM(psmBeforeEditRef.current);
      return;
    }
    syncProfile({ psm: myPSM });
  };

  // App Android : « Répondre » sur l'écran d'appel natif. L'appel est pris dès que l'interface
  // l'affiche (le serveur le redonne à la connexion), sans second appui sur « Répondre ».
  const [autoAnswerCallId, setAutoAnswerCallId] = useState<number | null>(null);
  const pendingNativeAnswerRef = useRef<{ callerId: number; until: number } | null>(null);
  const handleNativeAnswer = (callerId: number) => {
    if (activeCallId === callerId && isReceivingCall) {
      setAutoAnswerCallId(callerId);
    } else {
      pendingNativeAnswerRef.current = { callerId, until: Date.now() + 60_000 };
    }
  };

  // App Android : notifications FCM (jeton, autorisation, ouverture de conversation)
  useNativePush({ userId, setOpenChatIds, setActiveChatId, onAnswerCall: handleNativeAnswer });

  // --- PURGE PROACTIVE DU STOCKAGE LOCAL (HYGIÈNE STRICTE) ---
  useEffect(() => {
    try {
      const FORBIDDEN_STORAGE_KEYS = [
        'token',
        'encrypted_private_key',
        'encryptedPrivateKey',
        'vault',
        'vaultKey',
        'privateKey',
        'privateKeyJwk',
        'privateCryptoKey',
        'public_key',
        'publicKey'
      ];
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && (
          k.startsWith('wlm_priv_') || 
          k.startsWith('wlm_keys_') || 
          k.startsWith('wlm_pub_') ||
          k.startsWith('wlm_vault_') ||
          FORBIDDEN_STORAGE_KEYS.includes(k)
        )) {
          localStorage.removeItem(k);
        }
      }
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && (
          k.startsWith('wlm_priv_') || 
          k.startsWith('wlm_keys_') || 
          k.startsWith('wlm_pub_') ||
          k.startsWith('wlm_vault_') ||
          FORBIDDEN_STORAGE_KEYS.includes(k)
        )) {
          sessionStorage.removeItem(k);
        }
      }

      // Vérifier et nettoyer wlm_user s'il contient des champs interdits
      const rawUser = localStorage.getItem('wlm_user');
      if (rawUser) {
        try {
          const parsed = JSON.parse(rawUser);
          if (parsed && typeof parsed === 'object') {
            const sanitized = sanitizeUserForStorage(parsed);
            if (Object.keys(parsed).some(k => !['id', 'username', 'nickname', 'avatar', 'scene', 'status', 'rememberMe'].includes(k))) {
              localStorage.setItem('wlm_user', JSON.stringify(sanitized));
            }
          }
        } catch {}
      }
    } catch (e) {
      console.warn("[Sécurité] Nettoyage stockage résiduel:", e);
    }
  }, []);

  // --- RESTAURATION DE LA SESSION PERSISTANTE E2EE AU DÉMARRAGE ---
  useEffect(() => {
    let isCancelled = false;

    const restorePersistentSession = async () => {
      try {
        const savedUserStr = localStorage.getItem('wlm_user');

        if (!savedUserStr) {
          if (!isCancelled) setIsAuthInitializing(false);
          return;
        }

        const savedUser: Partial<User> = JSON.parse(savedUserStr);
        if (!savedUser || !savedUser.id || !savedUser.rememberMe) {
          if (!isCancelled) setIsAuthInitializing(false);
          return;
        }

        // 1. Tenter de synchroniser la session avec le serveur via le cookie HttpOnly
        let sessionToken = '';
        let serverUser: User | null = null;
        // Seule une RÉPONSE du serveur peut invalider l'appareil mémorisé : une erreur réseau
        // (mode avion, serveur injoignable, 502) le laissait croire à une session expirée et
        // effaçait « se souvenir de cet appareil ».
        let serverAnswered = false;
        try {
          const res = await axios.get('/api/user/me');
          serverAnswered = true;
          if (res.data && res.data.success && res.data.user) {
            serverUser = res.data.user;
            sessionToken = res.data.token || '';
          }
        } catch (authErr) {
          const status = (authErr as { response?: { status?: number } }).response?.status;
          serverAnswered = typeof status === 'number' && status < 500;
          console.warn("[E2EE Session] Session serveur non confirmée :", status ?? 'réseau');
        }

        if (!serverUser) {
          if (serverAnswered) {
            console.warn("[E2EE Session] Session expirée ou invalide côté serveur.");
            localStorage.removeItem('wlm_user');
            try { sessionStorage.setItem('wlm_session_notice', 'expired'); } catch { /* ignore */ }
          } else {
            try { sessionStorage.setItem('wlm_session_notice', 'offline'); } catch { /* ignore */ }
          }
          if (!isCancelled) setIsAuthInitializing(false);
          return;
        }

        if (sessionToken) {
          axios.defaults.headers.common['Authorization'] = `Bearer ${sessionToken}`;
        }

        // 2. Tenter de récupérer les clés E2EE persistées dans IndexedDB
        const keyRes = await E2EEKeyStorage.getKeys(savedUser.id);
        if (keyRes.success && keyRes.data) {
          const { publicKeyJwk, privateCryptoKey, protectedKey } = keyRes.data;

          // Vérification de concordance avec la clé publique du profil serveur
          let isKeyMatch = true;
          if (serverUser.public_key) {
            try {
              const serverPub = typeof serverUser.public_key === 'string'
                ? JSON.parse(serverUser.public_key)
                : serverUser.public_key;
              if (JSON.stringify(serverPub) !== JSON.stringify(publicKeyJwk)) {
                console.warn("[E2EE Session] Clé locale désynchronisée de la clé publique serveur.");
                isKeyMatch = false;
              }
            } catch {
              isKeyMatch = false;
            }
          }

          // Enregistrements d'appareil antérieurs à la signature des messages : pas de clé
          // RSA-PSS. Sans elle, impossible d'envoyer des messages signés → reconnexion
          // (le mot de passe permet de la recréer depuis le coffre).
          if (isKeyMatch && !protectedKey && !keyRes.data.signingCryptoKey) {
            console.warn("[E2EE Session] Clé de signature absente de cet appareil : reconnexion requise.");
            isKeyMatch = false;
          }

          if (isKeyMatch && protectedKey) {
            // Clé privée scellée par l'appareil : écran de déverrouillage (Hello, empreinte…)
            console.log("[E2EE Session] Clés scellées sur cet appareil : déverrouillage demandé.");
            if (!isCancelled) {
              setLockedSession({ serverUser, token: sessionToken, protectedKey });
              setIsDeviceRemembered(true);
            }
            localStorage.setItem('wlm_user', JSON.stringify(sanitizeUserForStorage({ ...serverUser, rememberMe: true })));
          } else if (isKeyMatch && privateCryptoKey) {
            console.log("[E2EE Session] Session et clés restaurées avec succès depuis cet appareil.");
            if (!isCancelled) {
              setMyKeys({
                publicKeyJwk,
                privateKey: privateCryptoKey,
                privateKeyJwk: privateCryptoKey,
                signingKey: keyRes.data.signingCryptoKey ?? null
              });
              setUser({ ...serverUser, token: sessionToken, rememberMe: true });
              setIsDeviceRemembered(true);
            }
            localStorage.setItem('wlm_user', JSON.stringify(sanitizeUserForStorage({ ...serverUser, rememberMe: true })));
          } else {
            console.warn("[E2EE Session] Clés locales périmées, nettoyage de la persistance.");
            await E2EEKeyStorage.removeKeys(savedUser.id);
            localStorage.setItem('wlm_user', JSON.stringify(sanitizeUserForStorage({ ...serverUser, rememberMe: false })));
            if (!isCancelled) {
              setUser({ ...serverUser, token: sessionToken, rememberMe: false });
              setIsDeviceRemembered(false);
            }
          }
        } else {
          console.warn("[E2EE Session] Clés locales introuvables ou corrompues:", keyRes.error);
          localStorage.setItem('wlm_user', JSON.stringify(sanitizeUserForStorage({ ...serverUser, rememberMe: false })));
          if (!isCancelled) {
            setUser({ ...serverUser, token: sessionToken, rememberMe: false });
            setIsDeviceRemembered(false);
          }
        }
      } catch (err) {
        console.error("[E2EE Session] Erreur lors de la restauration de la session:", err);
        localStorage.removeItem('wlm_user');
      } finally {
        if (!isCancelled) {
          setIsAuthInitializing(false);
        }
      }
    };

    restorePersistentSession();

    return () => {
      isCancelled = true;
    };
  }, []);

  /**
   * VERROUILLAGE DES CLÉS PAR L'APPAREIL (cf. DeviceLock.ts)
   * Déverrouillage au démarrage : l'appareil rend le secret après Windows Hello / empreinte,
   * la clé privée est réimportée NON EXTRACTIBLE, la session entre comme après une restauration.
   */
  const unlockDeviceSession = async (): Promise<DeviceLockFailure | null> => {
    const locked = lockedSession;
    if (!locked) return null;
    try {
      const privJwk = await unlockPrivateKey(locked.protectedKey);
      const privateCryptoKey = await importPrivateCryptoKey(privJwk, false);
      const signingKey = await importPrivateKeyForSigning(privJwk);
      const serverPub = typeof locked.serverUser.public_key === 'string' ? JSON.parse(locked.serverUser.public_key) : locked.serverUser.public_key;
      setMyKeys({ publicKeyJwk: serverPub, privateKey: privateCryptoKey, privateKeyJwk: privateCryptoKey, signingKey });
      setUser({ ...locked.serverUser, token: locked.token, rememberMe: true });
      setDeviceLockActive(true);
      setLockedSession(null);
      return null;
    } catch (err) {
      const reason = deviceLockFailure(err);
      console.warn('[DeviceLock] Déverrouillage refusé :', reason, err);
      return reason;
    }
  };
  /**
   * « Se connecter avec le mot de passe » : les clés scellées quittent cet appareil, et la
   * session de CE navigateur aussi (cookie retiré par le serveur ; les autres appareils restent
   * connectés). Sans cela, le cookie de 30 jours restait valable derrière l'écran de connexion.
   */
  const abandonLockedSession = async () => {
    const locked = lockedSession;
    if (!locked) return;
    try { await E2EEKeyStorage.removeKeys(locked.serverUser.id); } catch { /* stockage indisponible */ }
    try { await axios.post('/api/logout-device'); } catch { /* hors ligne : le cookie expirera */ }
    delete axios.defaults.headers.common['Authorization'];
    localStorage.setItem('wlm_user', JSON.stringify(sanitizeUserForStorage({ ...locked.serverUser, rememberMe: false })));
    setIsDeviceRemembered(false);
    setLockedSession(null);
  };
  /**
   * Clé privée (JWK) ouverte avec le mot de passe. Coffre de la connexion s'il est en mémoire,
   * sinon demandé au serveur avec la preuve du mot de passe (le profil ne le contient plus).
   */
  const privateJwkFromPassword = async (password: string): Promise<JsonWebKey | 'wrongPassword' | 'limited' | 'failed'> => {
    if (!user) return 'failed';
    const { vaultKey, authKeyHex, legacyAuthKeyHex } = await deriveZeroKnowledgeKeys(user.username, password);
    let vault = parseVault(user.encrypted_private_key);
    if (!vault) {
      const fetched = await fetchVault(authKeyHex, legacyAuthKeyHex);
      if ('error' in fetched) return fetched.error;
      vault = fetched.vault;
    }
    try {
      const jwk = await decryptPrivateKeyVault(vault.encryptedKeyBase64, vault.ivBase64, vaultKey);
      return jwk && typeof jwk === 'object' && jwk.d ? jwk : 'wrongPassword';
    } catch {
      return 'wrongPassword';
    }
  };
  /** Options → Sécurité : sceller les clés mémorisées avec l'appareil (et mémoriser si besoin). */
  const enableDeviceLock = async (password: string): Promise<DeviceLockOutcome> => {
    if (!user) return 'failed';
    const privJwk = await privateJwkFromPassword(password).catch(() => 'failed' as const);
    if (typeof privJwk === 'string') return privJwk;
    let blob: ProtectedKeyBlob;
    try {
      blob = await protectPrivateKey(user.id, user.username, privJwk);
    } catch (err) {
      console.warn('[DeviceLock] Scellement refusé :', deviceLockFailure(err), err);
      return deviceLockFailure(err);
    }
    const publicJwk = myKeysRef.current?.publicKeyJwk ?? parsePublicKeyJwk(user.public_key);
    if (!publicJwk) return 'failed';
    const saved = await E2EEKeyStorage.saveProtectedKeys(user.id, user.username, publicJwk, blob);
    if (!saved.success) return 'failed';
    localStorage.setItem('wlm_user', JSON.stringify(sanitizeUserForStorage({ ...user, rememberMe: true })));
    setIsDeviceRemembered(true);
    setUser(prev => (prev ? { ...prev, rememberMe: true } : prev));
    updateAppPrefs('security', { deviceLock: true });
    setDeviceLockActive(true);
    return 'ok';
  };
  /** Options → Sécurité : clés mémorisées de nouveau sans scellé (CryptoKey non extractible). */
  const disableDeviceLock = async (password: string): Promise<DeviceLockOutcome> => {
    if (!user) return 'failed';
    const privJwk = await privateJwkFromPassword(password).catch(() => 'failed' as const);
    if (typeof privJwk === 'string') return privJwk;
    const privateCryptoKey = await importPrivateCryptoKey(privJwk, false);
    const signingKey = await importPrivateKeyForSigning(privJwk);
    const publicJwk = myKeysRef.current?.publicKeyJwk ?? parsePublicKeyJwk(user.public_key);
    if (!publicJwk) return 'failed';
    const saved = await E2EEKeyStorage.saveKeys(user.id, user.username, publicJwk, privateCryptoKey, signingKey ?? undefined);
    if (!saved.success) return 'failed';
    updateAppPrefs('security', { deviceLock: false });
    setDeviceLockActive(false);
    return 'ok';
  };
  /**
   * Re-verrouillage : la page se recharge, la clé quitte la mémoire et l'écran de
   * déverrouillage revient (jamais pendant un appel). Après le délai d'inactivité choisi
   * (Options → Sécurité), onglet caché compris ; l'app Android a son propre verrou natif.
   */
  const lockDeviceNow = () => {
    if (!deviceLockActive || activeCallIdRef.current) return;
    // Les autres onglets de ce navigateur gardaient la clé en mémoire : ils se verrouillent aussi
    try {
      const channel = new BroadcastChannel(DEVICE_LOCK_CHANNEL);
      channel.postMessage({ type: 'lock', userId: user?.id });
      channel.close();
    } catch { /* BroadcastChannel indisponible */ }
    window.location.reload();
  };
  const relockMinutes = appPrefs.security.relockMinutes;
  const relockUserId = user?.id ?? null;
  // « Verrouiller maintenant » depuis un autre onglet du même compte (jamais pendant un appel)
  useEffect(() => {
    if (!deviceLockActive || !relockUserId || typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(DEVICE_LOCK_CHANNEL);
    channel.onmessage = (ev: MessageEvent) => {
      if (ev.data?.type === 'lock' && ev.data.userId === relockUserId && !activeCallIdRef.current) window.location.reload();
    };
    return () => channel.close();
  }, [deviceLockActive, relockUserId]);
  useEffect(() => {
    if (!deviceLockActive || !relockUserId || isNativeApp() || !relockMinutes) return;
    let lastActivity = Date.now();
    const resetActivity = () => { lastActivity = Date.now(); };
    const check = () => {
      if (Date.now() - lastActivity >= relockMinutes * 60 * 1000 && !activeCallIdRef.current) window.location.reload();
    };
    const onVisibility = () => { if (document.visibilityState === 'visible') check(); };
    const events: (keyof WindowEventMap)[] = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart', 'pointerdown'];
    events.forEach(ev => window.addEventListener(ev, resetActivity, { passive: true }));
    window.addEventListener('scroll', resetActivity, { passive: true, capture: true });
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(check, 15000);
    return () => {
      events.forEach(ev => window.removeEventListener(ev, resetActivity));
      window.removeEventListener('scroll', resetActivity, { capture: true });
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [deviceLockActive, relockUserId, relockMinutes]);

  // Auto-effacement du message de notification de persistance après 8s
  useEffect(() => {
    if (!persistenceNotice) return;
    const timer = setTimeout(() => {
      setPersistenceNotice(null);
    }, 8000);
    return () => clearTimeout(timer);
  }, [persistenceNotice]);

  /**
   * INITIALISATION ZERO-KNOWLEDGE LORS DE LA CONNEXION
   * 1. Reçoit loggedInUser et vaultKey (CryptoKey AES-GCM 256 bits non exportable).
   * 2. Déchiffre ou génère la paire de clés RSA.
   * 3. Importe la clé privée RSA en CryptoKey NON EXTRACTIBLE (extractable: false).
   * 4. Si rememberMe est coché : tente la persistance sécurisée dans IndexedDB.
   *    EXIGENCE ABSOLUE : Si la persistance échoue, la connexion RÉUSSIT quand même sans blocage.
   */
  /**
   * Connexion abandonnée (clés impossibles à mettre en place) : le cookie de session posé par
   * /api/login est retiré de CE navigateur, sinon une session valide y restait (autre onglet,
   * rechargement) alors que l'écran de connexion était réaffiché.
   */
  const abandonDeviceSession = () => {
    delete axios.defaults.headers.common['Authorization'];
    axios.post('/api/logout-device').catch(() => { /* hors ligne : le cookie expirera */ });
  };

  const handleUserLogin = async (loggedInUser: User & { loginStatus?: string }, vaultKey: CryptoKey, authKeyHex: string) => {
    // Statut CHOISI sur l'écran de connexion (pas le statut renvoyé par le serveur) : devient
    // la préférence de ce compte sur cet appareil
    if (isPresenceStatus(loggedInUser?.loginStatus)) savePreferredStatus(loggedInUser.id, loggedInUser.loginStatus);
    if (loggedInUser.token) {
      axios.defaults.headers.common['Authorization'] = `Bearer ${loggedInUser.token}`;
    }

    try {
      let pubJwk: JsonWebKey;
      let privJwk: JsonWebKey | null = null;

      if (loggedInUser.encrypted_private_key) {
        console.log("[Zero-Knowledge] Déchiffrement du coffre de clés privées...");
        const vault = typeof loggedInUser.encrypted_private_key === 'string'
          ? JSON.parse(loggedInUser.encrypted_private_key)
          : loggedInUser.encrypted_private_key;

        privJwk = await decryptPrivateKeyVault(vault.encryptedKeyBase64, vault.ivBase64, vaultKey);
        if (!privJwk) {
          abandonDeviceSession();
          notify(t.notices.vaultDecryptFailed, { icon: '⚠️' });
          return;
        }

        pubJwk = typeof loggedInUser.public_key === 'string'
          ? JSON.parse(loggedInUser.public_key)
          : loggedInUser.public_key;
      } else {
        console.log("[Zero-Knowledge] Génération de la première paire de clés RSA...");
        const keyPair = await generateKeyPair();
        pubJwk = keyPair.publicKeyJwk;
        privJwk = keyPair.privateKeyJwk;

        const vault = await encryptPrivateKeyVault(privJwk, vaultKey);
        // Preuve du mot de passe exigée par le serveur, même pour la première installation
        await axios.post('/api/user/keys', {
          userId: loggedInUser.id,
          publicKey: pubJwk,
          encryptedPrivateKey: vault,
          authKeyHex
        });
        // Chaînes JSON, comme le serveur les renvoie (type User) : les lectures suivantes
        // (verrouillage par l'appareil, changement de mot de passe) les décodent.
        loggedInUser.public_key = JSON.stringify(pubJwk);
        loggedInUser.encrypted_private_key = JSON.stringify(vault);
      }

      // Importation de la clé privée en CryptoKey native NON EXTRACTIBLE (protection anti-XSS)
      const privateCryptoKey = await importPrivateCryptoKey(privJwk, false);
      // Clé de signature (RSA-PSS) dérivée du MÊME matériel RSA — également non extractible.
      // Sert à authentifier la signalisation des appels (anti-MITM). Peut être null si non supporté.
      const signingKey = await importPrivateKeyForSigning(privJwk);

      const keys = {
        publicKeyJwk: pubJwk,
        privateKey: privateCryptoKey,
        privateKeyJwk: privateCryptoKey,
        signingKey
      };

      // 1. Initialisation de la session en mémoire vive
      setMyKeys(keys);
      setUser(loggedInUser);

      // 2. Gestion de la persistance locale sur cet appareil
      if (loggedInUser.rememberMe) {
        try {
          // Verrouillage des clés réglé sur cet appareil : scellées (Hello, empreinte…) plutôt
          // que CryptoKey ; refus ou échec → clés non mémorisées (jamais mémorisées en clair)
          let saveRes: { success: boolean; error?: string };
          let sealedWith: DeviceLockMethod | null = null;
          const lockWanted = getAppPrefs().security.deviceLock;
          const lockMethod = lockWanted ? await detectDeviceLock() : null;
          if (lockWanted && !lockMethod) {
            // Verrouillage demandé mais plus disponible ici (Hello désactivé, navigateur
            // changé…) : jamais de repli silencieux sur des clés mémorisées sans scellé
            saveRes = { success: false, error: 'device_lock_unavailable' };
          } else if (lockMethod) {
            try {
              const blob = await protectPrivateKey(loggedInUser.id, loggedInUser.username, privJwk);
              saveRes = await E2EEKeyStorage.saveProtectedKeys(loggedInUser.id, loggedInUser.username, pubJwk, blob);
              sealedWith = lockMethod;
            } catch (err) {
              console.warn('[DeviceLock] Scellement refusé à la connexion :', deviceLockFailure(err));
              saveRes = { success: false, error: 'device_lock_' + deviceLockFailure(err) };
            }
          } else {
            saveRes = await E2EEKeyStorage.saveKeys(
              loggedInUser.id,
              loggedInUser.username,
              pubJwk,
              privateCryptoKey,
              signingKey ?? undefined
            );
          }

          if (saveRes.success) {
            localStorage.setItem('wlm_user', JSON.stringify(sanitizeUserForStorage({ ...loggedInUser, rememberMe: true })));
            setIsDeviceRemembered(true);
            setDeviceLockActive(!!sealedWith);
            setPersistenceNotice(sealedWith ? t.deviceLock.loginEnabled.replace('{method}', methodName(t, sealedWith)) : t.auth.deviceRememberedSuccess);
          } else if (lockWanted) {
            localStorage.removeItem('wlm_user');
            setIsDeviceRemembered(false);
            setPersistenceNotice(lockMethod ? t.deviceLock.loginFailed.replace('{method}', methodName(t, lockMethod)) : t.deviceLock.loginUnavailable);
          } else {
            console.warn("[E2EE Storage] Échec persistance locale:", saveRes.error);
            // EXIGENCE UX ABSOLUE : La connexion n'est JAMAIS bloquée par l'échec de persistance
            localStorage.removeItem('wlm_user');
            setIsDeviceRemembered(false);
            setPersistenceNotice(t.auth.rememberPersistenceFailed);
          }
        } catch (saveErr) {
          console.warn("[E2EE Storage] Exception persistance locale:", saveErr);
          localStorage.removeItem('wlm_user');
          setIsDeviceRemembered(false);
          setPersistenceNotice(t.auth.rememberPersistenceFailed);
        }
      } else {
        // Case non cochée : purge stricte de tout stockage durable pour cet utilisateur
        try {
          await E2EEKeyStorage.removeKeys(loggedInUser.id);
        } catch {}
        localStorage.removeItem('wlm_user');
        setIsDeviceRemembered(false);
      }
    } catch (err) {
      console.error("[Zero-Knowledge] Erreur initialisation clés:", err);
      abandonDeviceSession();
      notify(t.notices.keysInitFailed, { icon: '⚠️' });
    }
  };

  // --- GESTION DE LA SESSION UTILISATEUR ---
  useEffect(() => {
    const syncAndInit = async () => {
      if (!user || !myKeys) return;
      
      let currentUser = user;
      if (currentUser.token) {
        axios.defaults.headers.common['Authorization'] = `Bearer ${currentUser.token}`;
      }

      try {
        const res = await axios.get(`/api/user/me`);
        if (res.data && res.data.user) {
          currentUser = { ...user, ...res.data.user };
          if (res.data.token) {
            currentUser.token = res.data.token;
            axios.defaults.headers.common['Authorization'] = `Bearer ${res.data.token}`;
          }
          setUser(currentUser);
          
          if (currentUser.global_private !== undefined) {
            setGlobalPrivateMode(currentUser.global_private === 1);
          }

          if (currentUser.rememberMe) {
            localStorage.setItem('wlm_user', JSON.stringify(sanitizeUserForStorage(currentUser)));
          }
        }
      } catch (err) {
        const r = (err as { response?: { status?: number; data?: { code?: string } } }).response;
        if (r?.status === 401 && r.data?.code === 'session_revoked') {
          // Session révoquée depuis un autre appareil : retour à l'écran de connexion
          await handleLogoutRef.current?.('session_revoked', { local: true });
          return;
        }
        console.warn("[Session] Impossible de synchroniser le profil:", err);
      }

      setMyNickname(currentUser.nickname || currentUser.username || 'Utilisateur');
      // Sans message perso : vide (l'interface affiche alors l'invite traduite « Entrez votre message perso »)
      setMyPSM(currentUser.psm || '');
      setMyAvatar(currentUser.avatar || '/assets/usertiles/chess.png');
      setMyScene(currentUser.scene || '/assets/scenes/0006.png');
      // Statut : dernier choix manuel mémorisé sur CET appareil (jamais l'absence automatique) ;
      // sans préférence locale (autre appareil, stockage vidé), on garde le statut actuel du
      // serveur s'il est en ligne (choisi sur un autre appareil encore connecté), sinon
      // « Disponible ». Le serveur (et donc les contacts) est aligné s'il diffère.
      const serverStatus = isPresenceStatus(currentUser.status) && currentUser.status !== 'offline' ? currentUser.status : null;
      const storedStatus = loadPreferredStatus(currentUser.id);
      const wantedStatus = storedStatus ?? serverStatus ?? 'online';
      // Première session sur cet appareil : on mémorise le statut adopté, pour qu'un futur
      // redémarrage pendant une absence automatique revienne bien à ce statut (l'absence
      // automatique n'est jamais mémorisée)
      if (!storedStatus) savePreferredStatus(currentUser.id, wantedStatus);
      setMyStatus(wantedStatus);
      if (currentUser.status !== wantedStatus) {
        axios.post('/api/user/update', { userId: currentUser.id, status: wantedStatus }).catch(() => { /* resynchronisé à la reconnexion */ });
      }
    };

    syncAndInit();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- synchronisation du profil une fois par session (compte connecté, clés prêtes), pas à chaque changement de profil
  }, [user?.id, !!myKeys]);

    /**
   * PERSISTENCE DE LA NAVIGATION
   */
  useEffect(() => {
    // Une fenêtre détachée ne persiste pas sa navigation (localStorage partagé
    // avec la fenêtre principale : on ne veut pas écraser ses onglets).
    if (DETACHED_CHAT_ID) return;
    saveOpenChatIds(openChatIds);
  }, [openChatIds]);

  useEffect(() => {
    if (DETACHED_CHAT_ID) return;
    saveActiveChatId(activeChatId);
  }, [activeChatId]);

  /**
   * ASSAINISSEMENT DES ONGLETS OUVERTS LORS DE LA RESTAURATION
   * Si des contacts enregistrés dans localStorage n'existent plus lors du rechargement,
   * ils sont filtrés proprement sans altérer l'ordre des onglets valides.
   */
  useEffect(() => {
    if (contacts && contacts.length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- retrait des onglets de contacts disparus, mise à jour fonctionnelle sans boucle
      setOpenChatIds(prev => {
        const contactIds = contacts.map(c => c.id);
        const sanitized = sanitizeOpenChatIds(prev, contactIds, SYSTEM_BOT_ID);
        if (sanitized.length !== prev.length) {
          return sanitized;
        }
        return prev;
      });
    }
  }, [contacts]);

  useEffect(() => {
    if (activeChatId !== 0 && activeChatId !== SYSTEM_BOT_ID && contacts && contacts.length > 0) {
      if (!contacts.some(c => c.id === activeChatId)) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- bascule vers un onglet valide quand le contact actif a disparu
        setActiveChatId(openChatIds.length > 0 ? openChatIds[0] : 0);
      }
    }
  }, [contacts, activeChatId, openChatIds]);

  /**
   * ENREGISTREMENT ET DÉCHIFFREMENT ASYNCHRONE DES ÉMOTICÔNES PERSONNALISÉES REÇUES
   */
  const registerReceivedCustomEmoticons = useCallback(async (
    receivedMap: Record<string, CustomEmoticonPayload>,
    ownerId: number
  ) => {
    // Une émoticône reçue est rangée sous son expéditeur, jamais dans la table globale
    const setCustomEmoticonsMap = (update: (prev: Record<string, { assetId: string; url: string; shortcut: string; isAnimated?: number; width?: number; height?: number }>) => Record<string, { assetId: string; url: string; shortcut: string; isAnimated?: number; width?: number; height?: number }>) =>
      setReceivedEmoticons(all => {
        const prev = all[ownerId] || {};
        const next = update(prev);
        return next === prev ? all : { ...all, [ownerId]: next };
      });
    if (!receivedMap || typeof receivedMap !== 'object') return;
    const token = user?.token;

    for (const [shortcut, info] of Object.entries(receivedMap)) {
      if (!info || !info.assetId || !info.key) continue;
      // Même forme qu'à la création (serveur) : sans cela, un contact pouvait envoyer « e » ou
      // un espace comme raccourci et remplacer chaque lettre de toutes les conversations par son
      // image, ou écraser un raccourci personnel
      if (!RECEIVED_SHORTCUT_RE.test(shortcut) || !RECEIVED_ASSET_ID_RE.test(String(info.assetId))) continue;
      if (!/[^A-Za-z0-9_]/.test(shortcut) || shortcut in EMOTICON_MAP) continue;
      if (myCustomShortcutsRef.current.has(shortcut)) continue;

      // 1. Déjà en mémoire ?
      const existingUrl = CustomEmoticonsDB.getMemoryUrl(info.assetId);
      if (existingUrl) {
        setCustomEmoticonsMap(prev => {
          if (prev[shortcut]?.url === existingUrl) return prev;
          return {
            ...prev,
            [shortcut]: {
              assetId: info.assetId,
              url: existingUrl,
              shortcut,
              isAnimated: info.animated ? 1 : 0,
              width: info.width,
              height: info.height
            }
          };
        });
        continue;
      }

      // 2. Déjà dans le cache IndexedDB ?
      const cachedBlob = await CustomEmoticonsDB.getCachedAsset(info.assetId);
      if (cachedBlob) {
        const url = CustomEmoticonsDB.getOrCreateObjectUrl(info.assetId, cachedBlob);
        setCustomEmoticonsMap(prev => ({
          ...prev,
          [shortcut]: {
            assetId: info.assetId,
            url,
            shortcut,
            isAnimated: info.animated ? 1 : 0,
            width: info.width,
            height: info.height
          }
        }));
        continue;
      }

      // 3. Téléchargement de l'asset chiffré depuis le serveur (Zero-Knowledge) et déchiffrement local
      try {
        const res = await axios.get(`/api/emoticons/custom/asset/${info.assetId}`, {
          responseType: 'arraybuffer',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined
        });

        if (res.data) {
          const decryptedBlob = await decryptCustomEmoticon(res.data, info.key, info.mime || 'image/png');
          if (decryptedBlob) {
            await CustomEmoticonsDB.saveCachedAsset(info.assetId, decryptedBlob, info.mime || 'image/png');
            const url = CustomEmoticonsDB.getOrCreateObjectUrl(info.assetId, decryptedBlob);
            setCustomEmoticonsMap(prev => ({
              ...prev,
              [shortcut]: {
                assetId: info.assetId,
                url,
                shortcut,
                isAnimated: info.animated ? 1 : 0,
                width: info.width,
                height: info.height
              }
            }));
          }
        }
      } catch (err) {
        console.warn("Échec téléchargement asset émoticône personnalisée:", info.assetId, err);
      }
    }
  }, [user?.token]);

  /**
   * CHARGEMENT ET SYNCHRONISATION DES ÉMOTICÔNES DU PROPRIÉTAIRE
   */
  const loadMyCustomEmoticons = useCallback(async () => {
    if (!user) return;
    try {
      await CustomEmoticonsDB.init();

      let serverRecords: EmoticonRow[] | null = null;
      // Le cookie HttpOnly suffit : user.token est souvent absent
      const token = user.token;
      const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
      try {
        const res = await axios.get('/api/emoticons/custom/my', { headers: authHeaders });
        if (res.data && res.data.success && Array.isArray(res.data.emoticons)) {
          serverRecords = res.data.emoticons;
        }
      } catch (err) {
        console.warn("Erreur chargement serveur émoticônes custom:", err);
      }

      // Enregistrements d'avant le rattachement au compte : attribués s'ils sont à nous
      if (serverRecords !== null) await CustomEmoticonsDB.adoptLegacy(new Set(serverRecords.map(s => s.id)));
      const localRecords = await CustomEmoticonsDB.getMyEmoticons();

      // Si la synchronisation serveur a réussi, purger localement les clés supprimées
      if (serverRecords !== null) {
        const serverIds = new Set(serverRecords.map(s => s.id));
        for (const local of localRecords) {
          if (!serverIds.has(local.id)) {
            await CustomEmoticonsDB.deleteMyEmoticon(local.id);
          }
        }
      }

      const merged: MyEmoticonRecord[] = [];
      const newMap: Record<string, { assetId: string; url: string; shortcut: string; isAnimated?: number; width?: number; height?: number }> = {};

      const listToProcess: EmoticonRow[] = serverRecords !== null ? serverRecords : localRecords;
      const keys = myKeysRef.current;
      for (const item of listToProcess) {
        const local = localRecords.find(l => l.id === item.id);
        let keyBase64 = local?.keyBase64 || item.keyBase64 || '';
        const encryptedKey = (item as { encrypted_key?: string | null }).encrypted_key;
        if (!keyBase64 && encryptedKey && keys) {
          // Clé absente de cet appareil (déconnexion, autre appareil) : reprise depuis la copie
          // chiffrée pour notre clé publique, puis remise dans le trousseau local
          try {
            const opened = await decryptFromLocal<{ k?: string }>(JSON.parse(encryptedKey), keys.privateKeyJwk);
            if (opened && typeof opened.k === 'string' && opened.k) keyBase64 = opened.k;
          } catch { /* copie illisible : émoticône sans clé */ }
        } else if (keyBase64 && serverRecords !== null && encryptedKey === null && keys) {
          // Émoticône créée avant la sauvegarde des clés : copie envoyée une fois
          try {
            const payload = JSON.stringify(await encryptForLocal({ k: keyBase64 }, keys.publicKeyJwk));
            await axios.post('/api/emoticons/custom/key', { id: item.id, encryptedKey: payload }, { headers: authHeaders });
          } catch { /* réessayé au prochain chargement */ }
        }
        const record: MyEmoticonRecord = {
          id: item.id,
          shortcut: item.shortcut,
          keyBase64,
          mimeType: item.mime_type || item.mimeType || 'image/png',
          width: item.width || 0,
          height: item.height || 0,
          isAnimated: item.is_animated !== undefined ? item.is_animated : (item.isAnimated || 0),
          createdAt: item.created_at || item.createdAt || Date.now()
        };
        merged.push(record);
        if (keyBase64 && !local?.keyBase64) {
          try { await CustomEmoticonsDB.saveMyEmoticon(record); } catch { /* trousseau indisponible */ }
        }

        let cachedBlob = await CustomEmoticonsDB.getCachedAsset(item.id);
        if (!cachedBlob && keyBase64) {
          try {
            const assetRes = await axios.get(`/api/emoticons/custom/asset/${item.id}`, {
              responseType: 'arraybuffer',
              headers: authHeaders
            });
            if (assetRes.data) {
              const decrypted = await decryptCustomEmoticon(assetRes.data, keyBase64, record.mimeType);
              if (decrypted) {
                await CustomEmoticonsDB.saveCachedAsset(item.id, decrypted, record.mimeType);
                cachedBlob = decrypted;
              }
            }
          } catch {
            // Ignorer silencieusement si non disponible
          }
        }

        if (cachedBlob) {
          const url = CustomEmoticonsDB.getOrCreateObjectUrl(item.id, cachedBlob);
          newMap[record.shortcut] = {
            assetId: record.id,
            url,
            shortcut: record.shortcut,
            isAnimated: record.isAnimated,
            width: record.width,
            height: record.height
          };
        }
      }

      setMyCustomEmoticons(merged);

      const newShortcutsSet = new Set(Object.keys(newMap));
      setCustomEmoticonsMap(prev => {
        const next = { ...prev };
        // Purger les anciens raccourcis du propriétaire qui n'existent plus
        for (const oldShortcut of myCustomShortcutsRef.current) {
          if (!newShortcutsSet.has(oldShortcut)) {
            delete next[oldShortcut];
          }
        }
        // Ajouter / mettre à jour les raccourcis actuels
        Object.assign(next, newMap);
        return next;
      });
      myCustomShortcutsRef.current = newShortcutsSet;
    } catch (err) {
      console.error("Erreur loadMyCustomEmoticons:", err);
    }
  }, [user]);

  const handleCustomEmoticonsChange = useCallback((deletedShortcut?: string) => {
    if (deletedShortcut) {
      myCustomShortcutsRef.current.delete(deletedShortcut);
      setCustomEmoticonsMap(prev => {
        if (!prev[deletedShortcut]) return prev;
        const next = { ...prev };
        delete next[deletedShortcut];
        return next;
      });
    }
    loadMyCustomEmoticons();
  }, [loadMyCustomEmoticons]);

  useEffect(() => {
    if (user?.id) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- chargement asynchrone des émoticônes perso à la connexion
      loadMyCustomEmoticons();
    }
  }, [user?.id, loadMyCustomEmoticons]);

  /**
   * DÉCHIFFREMENT D'UN TABLEAU DE MESSAGES
   */
  const decryptMessageArray = useCallback(async (msgs: Array<Partial<Message> & { sender_name?: string }>) => {
    const results: Message[] = [];
    const seenInHistory = new Set<string>();
    for (const m of msgs) {
      let decryptedText = '';
      let decryptedAudio: string | null = null;
      let decryptedStyle: DecryptedPayload['style'] = null;
      let fileData: FileDataPayload | undefined;

      // AUTHENTIFICATION + DÉCHIFFREMENT (enveloppe signée v2). Les anciens messages
      // (v1, avant les signatures) restent lisibles mais sont signalés « non vérifiés ».
      const opened = await authenticateIncoming(
        m.text,
        Number(m.sender_id ?? m.senderId),
        Number(m.receiver_id ?? m.receiverId),
        Number(user?.id),
        m.timestamp ? Date.parse(String(m.timestamp)) : undefined
      );
      // Anti-rejeu : un même message signé n'apparaît qu'une fois dans l'historique
      if (opened.mid) {
        if (seenInHistory.has(opened.mid)) continue;
        seenInHistory.add(opened.mid);
        seenMidsRef.current.add(opened.mid);
      }
      const payload = DISPLAYABLE_AUTH.has(opened.status) ? (opened.payload as DecryptedPayload | null) : null;
      if (payload) {
        if (payload.type === 'file' && payload.fileId) {
          decryptedText = tRef.current.notices.fileLabel.replace('{name}', payload.fileName || tRef.current.notices.fileDefaultName);
          fileData = payload as FileDataPayload;
        } else {
          decryptedText = payload.text ?? '';
        }
        if (payload.audio) decryptedAudio = payload.audio;
        if (payload.style) decryptedStyle = payload.style;
        if (payload.customEmoticons) {
          registerReceivedCustomEmoticons(payload.customEmoticons, Number(m.sender_id ?? m.senderId));
        }
      }

      const isSender = resolveMessageSide(m, user?.id) === 'self';
      const formattedTime = formatMessageTime(m.timestamp, m.time);
      const contactObj = contactsRef.current.find(c => c.id === (m.sender_id || m.senderId));
      const contactResolvedName = contactObj ? (contactObj.nickname || contactObj.username) : null;

      const finalSender = isSender
        ? (myNickname || user?.nickname || user?.username || 'Moi')
        : (contactResolvedName || m.sender_name || (m.sender && m.sender !== 'Contact' ? m.sender : null) || 'Contact');

      results.push({ 
        ...m, 
        id: m.id,
        sender_id: m.sender_id || m.senderId,
        senderId: m.sender_id || m.senderId,
        receiver_id: m.receiver_id || m.receiverId,
        receiverId: m.receiver_id || m.receiverId,
        text: decryptedText, 
        audio: decryptedAudio,
        style: decryptedStyle ? (typeof decryptedStyle === 'string' ? JSON.parse(decryptedStyle) : decryptedStyle) : null,
        sender: finalSender,
        time: formattedTime,
        timestamp: m.timestamp,
        fileData: fileData,
        delivery_status: m.delivery_status || 'sent',
        type: payload?.type || 'text',
        _auth: opened.status,
        _authCode: opened.code,
        mid: opened.mid
      });
    }
    return results;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refs stables ; ajouter registerReceivedCustomEmoticons relancerait les chargements d'historique
  }, [user?.id, user?.nickname, user?.username, myNickname, authenticateIncoming]);

  /**
   * CHARGEMENT DE L'HISTORIQUE D'UNE CONVERSATION (UNIFIÉ SANS DOUBLON)
   */
  const loadChatHistory = useCallback(async (chatId: number, opts?: { incremental?: boolean }) => {
    // incremental : rattrapage après coupure — on AJOUTE seulement les messages manquants
    // sans remplacer la liste (qui peut contenir des messages privés ou système locaux).
    const incremental = !!opts?.incremental;
    const keys = myKeysRef.current;
    if (!user || chatId === 0) return;

    // L'Assistant OpenWLM est un service 100% local (hors réseau et hors BDD)
    if (chatId === SYSTEM_BOT_ID) {
      setMessages(prev => {
        if (prev[SYSTEM_BOT_ID] && prev[SYSTEM_BOT_ID].length > 0) return prev;
        const welcomeMsg: Message = {
          senderId: SYSTEM_BOT_ID,
          receiverId: user.id,
          sender: 'OpenWLM',
          text: tRef.current.bot.localWelcome,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          timestamp: new Date().toISOString()
        };
        return { ...prev, [SYSTEM_BOT_ID]: [welcomeMsg] };
      });
      return;
    }

    if (!keys) return;
    if (loadingChatsRef.current.has(chatId)) return;
    loadingChatsRef.current.add(chatId);

    try {
      // Copie locale lue au préchargement : base de la fusion si aucun rendu n'a encore
      // reporté ces messages dans messagesRef (sinon ils manqueraient dans la copie réécrite)
      let cachedBase: Message[] = [];
      // 1. Préchargement du cache local rapide (IndexedDB) — sauf si l'option est désactivée
      if (!incremental && getAppPrefs().messages.keepLocalHistory) try {
        const cached = await LocalDB.getMessages<Message>(`${user.id}_${chatId}`, keys.privateKeyJwk);
        if (cached && cached.length > 0) {
          // Le cache local contient des messages DÉJÀ authentifiés et déchiffrés (chiffrés
          // localement) : on ne les ré-ouvre pas. Seules les entrées vérifiées sont reprises ;
          // celles d'un ancien client (sans verdict, ou non signées) attendent la synchro
          // serveur ci-dessous, qui les refusera si elles ne sont pas signées.
          const decryptedCached: Message[] = cached
            .filter(m => m._auth === 'verified')
            .map(m => ({ ...m, time: formatMessageTime(m.timestamp, m.time) }));
          cachedBase = decryptedCached;
          setMessages(prev => {
            if (!prev[chatId] || prev[chatId].length === 0) {
              return { ...prev, [chatId]: decryptedCached };
            }
            return prev;
          });
        }
      } catch (err) {
        console.warn("Erreur lecture cache local:", err);
      }

      // 2. Synchronisation avec l'historique officiel du serveur (source de vérité)
      try {
        // Un message reçu en direct APRÈS ce moment n'est pas dans la réponse : il est conservé
        const requestedAt = Date.now();
        const res = await axios.get(`/api/messages/${user.id}/${chatId}`);
        if (Array.isArray(res.data)) {
          // Seuls les derniers messages sont renvoyés ; les plus anciens se chargent à la demande
          const hasMore = res.headers?.['x-has-more'] === '1';
          if (!incremental) setHistoryHasMore(prev => (prev[chatId] === hasMore ? prev : { ...prev, [chatId]: hasMore }));
          const serverMsgs = await decryptMessageArray(res.data);
          // Les messages indéchiffrables (ex. chiffrés pour une ancienne clé) restent masqués ;
          // les messages rejetés (signature invalide, texte clair) sont AFFICHÉS comme tels.
          const validServerMsgs = serverMsgs.filter(m => m._auth !== 'undecryptable');

          if (incremental) {
            const currentMsgs = messagesRef.current[chatId] || [];
            const knownIds = new Set(currentMsgs.map(m => m.id).filter(Boolean));
            const knownMids = new Set(currentMsgs.map(m => m.mid).filter(Boolean));
            const serverById = new Map(validServerMsgs.filter(m => m.id).map(m => [m.id, m]));
            let changed = false;
            // Statuts (remis / lu) mis à jour pendant la coupure
            const updated = currentMsgs.map(m => {
              const srv = m.id ? serverById.get(m.id) : undefined;
              if (srv && srv.delivery_status && srv.delivery_status !== m.delivery_status) {
                changed = true;
                return { ...m, delivery_status: srv.delivery_status };
              }
              return m;
            });
            const missing = validServerMsgs.filter(m =>
              (!m.id || !knownIds.has(m.id)) && (!m.mid || !knownMids.has(m.mid))
            );
            if (missing.length > 0 || changed) {
              // À leur place chronologique (pas après ce qui est arrivé en direct entre-temps)
              setMessages(prev => ({ ...prev, [chatId]: insertByTime(updated, missing) }));
            }
            // Messages du contact manqués pendant la coupure : mêmes effets qu'une réception en
            // direct (non-lu, son, accusé « remis ») — avant, ils apparaissaient en silence et
            // l'expéditeur ne les voyait jamais « remis » avant l'accusé de lecture.
            const fromContact = missing.filter(m => (m.sender_id ?? m.senderId) === chatId && !isSystemLine(m));
            if (fromContact.length > 0) {
              const visibleHere = typeof document !== 'undefined' && document.visibilityState === 'visible'
                && document.hasFocus() && activeChatIdRef.current === chatId;
              if (!visibleHere) setUnreadCounts(prev => ({ ...prev, [chatId]: (prev[chatId] || 0) + fromContact.length }));
              // `catchUp` : manqués pendant que l'app Android était en arrière-plan, sa
              // notification a déjà sonné
              SoundManager.play('NEW_MESSAGE', { catchUp: true });
              const s = socketRef.current;
              if (s) {
                for (const m of fromContact) {
                  if (typeof m.id === 'number' && !m.isPrivate) s.emit('message_delivered', { messageId: m.id, senderId: chatId });
                }
              }
            }
          } else {
            // Historique serveur + ce qui n'existe que sur l'appareil (messages privés, lignes
            // système, envois en cours) : rien de local n'est plus écrasé par le rechargement
            const baseFor = (current: Message[] | undefined) => withLocalOnly(current || [], cachedBase);
            // Tolérance d'une minute entre l'horloge du serveur (horodatage) et celle d'ici
            const keepSince = requestedAt - 60000;
            // Page partielle : les messages plus anciens déjà affichés (« Messages précédents »)
            // ne sont pas dans la réponse, mais n'ont pas été supprimés
            const oldestServerId = hasMore ? validServerMsgs.reduce((min, m) => (typeof m.id === 'number' && m.id < min ? m.id : min), Number.MAX_SAFE_INTEGER) : 0;
            const withOlder = (list: Message[]) =>
              oldestServerId ? list.filter(m => typeof m.id === 'number' && m.id < oldestServerId) : [];
            setMessages(prev => {
              const merged = mergeServerHistory(baseFor(prev[chatId]), validServerMsgs, keepSince);
              const older = withOlder(prev[chatId] || []);
              return { ...prev, [chatId]: older.length ? insertByTime(merged, older) : merged };
            });
            // Copie locale chiffrée : historique serveur ET messages privés (sinon perdus au
            // rechargement, puisque le serveur ne les a jamais eus). Calculée avec la même base
            // que l'affichage, copie lue au préchargement comprise.
            if (getAppPrefs().messages.keepLocalHistory) {
              // + messages locaux enregistrés pendant le chargement (pas encore affichés)
              const recent = recentLocalSavesRef.current.get(chatId) || [];
              const merged = mergeServerHistory(withLocalOnly(baseFor(messagesRef.current[chatId]), recent), validServerMsgs, keepSince);
              await LocalDB.setHistory(`${user.id}_${chatId}`, cacheableHistory(merged), keys.publicKeyJwk);
              // Ceux qui sont maintenant dans la copie réécrite n'ont plus besoin d'être suivis
              const left = (recentLocalSavesRef.current.get(chatId) || []).filter((m) => !recent.includes(m));
              if (left.length) recentLocalSavesRef.current.set(chatId, left); else recentLocalSavesRef.current.delete(chatId);
            }
          }
        }
      } catch (err) {
        console.warn(`Erreur récupération messages serveur pour ${chatId}:`, err);
      }
    } catch (err) {
      console.error(`Erreur chargement historique pour ${chatId}:`, err);
    } finally {
      loadingChatsRef.current.delete(chatId);
    }
  }, [user, decryptMessageArray]);

  /** « Messages précédents » : la page qui précède le plus ancien message affiché. */
  const loadingOlderRef = useRef(false);
  const loadOlderMessages = useCallback(async (chatId: number) => {
    if (!user || loadingOlderRef.current) return;
    const current = messagesRef.current[chatId] || [];
    const oldestId = current.reduce((min, m) => (typeof m.id === 'number' && m.id > 0 && m.id < min ? m.id : min), Number.MAX_SAFE_INTEGER);
    if (oldestId === Number.MAX_SAFE_INTEGER) return;
    loadingOlderRef.current = true;
    try {
      const res = await axios.get(`/api/messages/${user.id}/${chatId}`, { params: { before: oldestId } });
      if (!Array.isArray(res.data)) return;
      const older = (await decryptMessageArray(res.data)).filter(m => m._auth !== 'undecryptable');
      setHistoryHasMore(prev => ({ ...prev, [chatId]: res.headers?.['x-has-more'] === '1' }));
      setMessages(prev => {
        const list = prev[chatId] || [];
        const known = new Set(list.map(m => m.id).filter(Boolean));
        return { ...prev, [chatId]: insertByTime(list, older.filter(m => !m.id || !known.has(m.id))) };
      });
    } catch (err) {
      console.warn('[Historique] Chargement des messages précédents impossible :', err);
    } finally {
      loadingOlderRef.current = false;
    }
  }, [user, decryptMessageArray]);

  /**
   * CHARGEMENT AUTOMATIQUE DE L'HISTORIQUE AU DÉMARRAGE (POUR LES ONGLETS OUVERTS)
   */
  // Seuls les onglets NOUVELLEMENT ouverts sont chargés : recharger tous les onglets à
  // chaque ouverture effaçait les messages locaux (mode privé, lignes système) des autres.
  const autoLoadedChatsRef = useRef<Set<number>>(new Set());
  useEffect(() => { autoLoadedChatsRef.current = new Set(); }, [user?.id]);
  useEffect(() => {
    const loaded = autoLoadedChatsRef.current;
    loaded.forEach(id => { if (!openChatIds.includes(id)) loaded.delete(id); });
    if (user && myKeys && openChatIds.length > 0) {
      openChatIds.forEach(id => {
        if (loaded.has(id)) return;
        loaded.add(id);
        loadChatHistory(id);
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- relance seulement si la liste des onglets change vraiment (JSON) ou quand les clés deviennent prêtes
  }, [user, !!myKeys, JSON.stringify(openChatIds), loadChatHistory]);

  /**
   * RATTRAPAGE APRÈS COUPURE
   * Un message reçu pendant que le socket était coupé (mobile en veille, réseau perdu)
   * est bien stocké côté serveur mais n'est jamais poussé en direct : sans rattrapage,
   * il n'apparaissait qu'en rouvrant la conversation. On recharge donc l'historique des
   * onglets ouverts à chaque reconnexion du socket et au retour au premier plan.
   */
  const openChatIdsRef = useRef(openChatIds);
  useEffect(() => { openChatIdsRef.current = openChatIds; }, [openChatIds]);
  const lastResyncRef = useRef(0);

  // Conversations NON ouvertes ayant reçu des messages pendant la coupure (ou avant la
  // connexion) : on ouvre leurs onglets, comme le ferait un message reçu en direct.
  const fetchPendingConversations = useCallback(async () => {
    if (!user) return;
    try {
      const res = await axios.get('/api/conversations/pending');
      if (!Array.isArray(res.data)) return;
      const ids: number[] = res.data
        .map((r: { contactId?: unknown }) => Number(r.contactId))
        .filter((id: number) => Number.isInteger(id) && id > 0);
      if (ids.length === 0) return;
      setOpenChatIds(prev => {
        const added = ids.filter(id => !prev.includes(id));
        return added.length > 0 ? [...prev, ...added] : prev;
      });
      if (typeof window !== 'undefined' && window.innerWidth <= 768) {
        setActiveChatId(prev => (prev === 0 ? ids[0] : prev));
      }
    } catch (err) {
      console.warn("[Sync] Impossible de récupérer les conversations en attente:", err);
    }
  }, [user]);

  // Au démarrage de la session (clés E2EE prêtes)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- chargement asynchrone des conversations en attente au démarrage de la session
    if (user && myKeys) fetchPendingConversations();
  }, [user, myKeys, fetchPendingConversations]);

  const resyncOpenChats = useCallback((force = false) => {
    const now = Date.now();
    // visibilitychange + pageshow arrivent souvent ensemble : un seul rechargement
    if (!force && now - lastResyncRef.current < 1500) return;
    lastResyncRef.current = now;
    const ids = new Set(openChatIdsRef.current);
    if (activeChatIdRef.current) ids.add(activeChatIdRef.current);
    ids.forEach(id => { if (id !== SYSTEM_BOT_ID) loadChatHistory(id, { incremental: true }); });
    fetchPendingConversations();
  }, [loadChatHistory, fetchPendingConversations]);
  const resyncOpenChatsRef = useRef(resyncOpenChats);
  // Appel en cours ou en sonnerie, lisible depuis les handlers socket
  const activeCallIdRef = useRef<number | null>(null);
  // eslint-disable-next-line react-hooks/immutability -- copie de l'état dans une ref, lue par les gestionnaires socket
  useEffect(() => { activeCallIdRef.current = activeCallId; }, [activeCallId]);

  // Nouvelle version de l'interface sur le serveur : bandeau, et rechargement automatique quand
  // rien ne serait perdu (clés mémorisées sur l'appareil, aucun appel / envoi / saisie en cours)
  const appUpdate = useAppUpdate({
    socket,
    // Pas encore connecté (écran de connexion) : rien à perdre
    canAutoReload: () => !user || (isDeviceRemembered && !activeCallIdRef.current
      && fileUploads.length === 0 && !isRecording && !inputText.trim()
      && Object.values(draftsRef.current).every(d => !d?.trim()))
  });
  // Déconnexion lisible depuis les handlers socket (enregistrés une fois par session)
  const handleLogoutRef = useRef<((reason?: string, opts?: { local?: boolean }) => Promise<void>) | null>(null);
  // Déconnexion en cours sur CET appareil : la coupure de connexion qui suit n'est pas à vérifier
  const loggingOutRef = useRef(false);
  useEffect(() => { resyncOpenChatsRef.current = resyncOpenChats; }, [resyncOpenChats]);

  useEffect(() => {
    if (!user) return;
    const onVisible = () => { if (document.visibilityState === 'visible') resyncOpenChatsRef.current(); };
    const onResume = () => resyncOpenChatsRef.current();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onResume);
    window.addEventListener('online', onResume);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onResume);
      window.removeEventListener('online', onResume);
    };
  }, [user]);

  /**
   * AUTO-SCROLL DES MESSAGES
   */
  // Suivi de la position de lecture : « en bas » (moins de 80 px) → le journal suit les nouveaux messages
  const stickToBottomRef = useRef(true);
  const lastScrolledChatRef = useRef(0);
  useEffect(() => {
    const container = chatEndRef.current?.parentElement;
    if (!container) return;
    const onScroll = () => {
      stickToBottomRef.current = container.scrollHeight - container.scrollTop - container.clientHeight < 80;
    };
    stickToBottomRef.current = true;
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, [activeChatId]);

  // Défilement automatique seulement si l'utilisateur était en bas (ou vient d'envoyer), et
  // seulement pour la conversation affichée : relire l'historique n'est plus interrompu par un
  // accusé ou un message d'une autre conversation
  const activeChatMessages = messages[activeChatId];
  useEffect(() => {
    const list = activeChatMessages || [];
    const last = list[list.length - 1];
    const mine = !!last && !!user && resolveMessageSide(last, user.id) === 'self';
    const chatChanged = lastScrolledChatRef.current !== activeChatId;
    lastScrolledChatRef.current = activeChatId;
    if (!chatChanged && !mine && !stickToBottomRef.current) return;
    const timer = setTimeout(() => {
      chatEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }, 50);
    return () => clearTimeout(timer);
  }, [activeChatMessages, activeChatId, user]);

  /**
   * GESTION DES SOCKETS (CONNEXION & ÉVÉNEMENTS)
   */
  useEffect(() => {
    if (user?.id) {
      // Statut demandé au serveur à chaque (re)connexion : préférence mémorisée à la
      // première connexion de la session, puis le statut courant (absence auto comprise).
      let socketConnectedOnce = false;
      const newSocket = io({
        auth: (cb) => cb({
          token: user.token,
          // Sans préférence locale : rien n'est imposé, le serveur garde le statut en cours
          status: socketConnectedOnce ? myStatusLiveRef.current : (loadPreferredStatus(user.id) ?? undefined)
        })
      });
      newSocket.on('connect', () => { socketConnectedOnce = true; });

      let hasConnectedOnce = false;
      // Fenêtre de silence après notre propre (re)connexion : les contacts qui se
      // reconnectent en masse (ex. redémarrage du serveur) ne déclenchent pas une rafale.
      let signInQuietUntil = Date.now() + 10000;
      // SESSION RÉVOQUÉE (« Déconnecter mes autres sessions », changement de mot de passe,
      // déconnexion sur un autre appareil) : le serveur coupe la connexion temps réel. Un autre
      // onglet du MÊME navigateur partage le cookie, qui vient peut-être d'être renouvelé : on
      // vérifie donc la session avant tout. Valide → simple reconnexion ; révoquée → retour à
      // l'écran de connexion, sans appeler /api/logout (qui révoquerait la session des autres).
      let checkingSession = false;
      // Erreur réseau pendant la vérification : nouvel essai (5 s, 15 s, 45 s, puis 60 s) tant que
      // la connexion temps réel n'est pas rétablie — avant, l'app restait affichée mais morte.
      let sessionRetryTimer: ReturnType<typeof setTimeout> | null = null;
      let sessionRetryDelay = 5000;
      const verifySessionOrLogout = async () => {
        if (checkingSession || loggingOutRef.current) return;
        checkingSession = true;
        if (sessionRetryTimer) { clearTimeout(sessionRetryTimer); sessionRetryTimer = null; }
        // Une seconde chance après un court délai : un autre onglet de ce navigateur vient
        // peut-être de recevoir le cookie renouvelé (même stockage de cookies)
        const sessionStatus = async () => {
          try { await axios.get('/api/user/me'); return 'valid'; } catch (err) {
            const r = (err as { response?: { status?: number; data?: { code?: string } } }).response;
            if (r?.status === 401 && r.data?.code === 'session_revoked') return 'revoked';
            // Jeton expiré (403 sans code) ou refusé : la session est terminée
            if (r?.status === 401 || r?.status === 403) return 'expired';
            return 'unknown';
          }
        };
        try {
          let st = await sessionStatus();
          if (st === 'revoked') {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            st = await sessionStatus();
          }
          if (st === 'valid') {
            sessionRetryDelay = 5000;
            if (!newSocket.connected) newSocket.connect();
          } else if (st === 'revoked') {
            await handleLogoutRef.current?.('session_revoked', { local: true });
          } else if (st === 'expired') {
            await handleLogoutRef.current?.('session_expired', { local: true });
          } else if (!newSocket.connected) {
            sessionRetryTimer = setTimeout(() => { sessionRetryTimer = null; if (!newSocket.connected) verifySessionOrLogout(); }, sessionRetryDelay);
            sessionRetryDelay = Math.min(sessionRetryDelay * 3, 60000);
          }
        } finally {
          checkingSession = false;
        }
      };
      newSocket.on('session_revoked', () => { verifySessionOrLogout(); });
      newSocket.on('session_expired', () => { verifySessionOrLogout(); });
      // Connexion coupée PAR LE SERVEUR (changement de mot de passe, déconnexion sur un autre
      // appareil…) : Socket.IO ne se reconnecte pas seul dans ce cas. Session toujours valide
      // (cookie renouvelé) → reconnexion ; révoquée → écran de connexion.
      newSocket.on('disconnect', (reason) => {
        if (reason === 'io server disconnect' && !loggingOutRef.current) verifySessionOrLogout();
      });
      newSocket.on('connect_error', (err: Error & { data?: { code?: string } }) => {
        if (err?.data?.code === 'session_revoked') verifySessionOrLogout();
      });

      newSocket.on('connect', () => {
        signInQuietUntil = Date.now() + 10000;
        refreshResumableGames();
        // Reconnexion : récupérer ce qui a été reçu pendant la coupure
        if (hasConnectedOnce) resyncOpenChatsRef.current(true);
        hasConnectedOnce = true;
      });

      // Réception d'un message (texte ou audio, éventuellement chiffré)
      newSocket.on('receive_message', async (data) => {
        const senderId = data.senderId || data.sender_id;
        const isSender = resolveMessageSide({ senderId, sender_id: senderId }, user.id) === 'self';
        // AUTHENTIFICATION + DÉCHIFFREMENT (enveloppe signée v2)
        const myIdNum = Number(user.id);
        const senderIdNum = Number(senderId);
        // La date de réception du serveur sert à rejeter un vieux message re-présenté comme nouveau
        const opened = await authenticateIncoming(data.text, senderIdNum, Number(data.receiverId ?? data.receiver_id), myIdNum,
          data.timestamp ? Date.parse(String(data.timestamp)) : undefined);
        const authStatus: EnvelopeStatus = opened.status;
        if (authStatus !== 'verified') {
          console.warn(`[Security] Message ${data.id ?? ''} de ${senderIdNum} : ${authStatus}${opened.reason ? ' (' + opened.reason + ')' : ''}`);
        }

        // Anti-rejeu : un même message signé (mid) n'est accepté qu'une fois
        if (opened.mid) {
          if (seenMidsRef.current.has(opened.mid)) {
            console.warn(`[Security] Message rejoué ignoré (mid ${opened.mid}).`);
            return;
          }
          seenMidsRef.current.add(opened.mid);
        }

        // Seuls les champs de contenu du payload sont repris (sanitizeDecryptedPayload) :
        // il ne peut pas écraser id, senderId, timestamp, delivery_status…
        const payload = DISPLAYABLE_AUTH.has(authStatus) ? (opened.payload as DecryptedPayload | null) : null;
        let decryptedData: Message & DecryptedPayload & { isPrivate?: boolean } = { ...data, text: '', audio: null, style: null };
        let fileData: FileDataPayload | undefined;
        if (payload) {
          decryptedData = { ...decryptedData, ...payload };
          if (payload.type === 'file' && payload.fileId) {
            fileData = payload as FileDataPayload;
            decryptedData.text = tRef.current.notices.fileLabel.replace('{name}', payload.fileName || tRef.current.notices.fileDefaultName);
          }
          if (payload.customEmoticons) {
            registerReceivedCustomEmoticons(payload.customEmoticons, senderIdNum);
          }
        }

        // MULTI-SESSION : si le message vient d'une autre session du compte courant (isSender),
        // la conversation concernée est celle du destinataire, pas la nôtre.
        const receiverId = data.receiverId ?? data.receiver_id;
        const conversationContactId: number = isSender ? receiverId : senderId;

        // Résolution précise du nom réel de l'expéditeur (Carnet de contacts > Payload E2EE > Socket Server)
        const contactFromList = contactsRef.current.find(c => c.id === conversationContactId);
        const contactResolvedName = contactFromList ? (contactFromList.nickname || contactFromList.username) : null;
        const finalSenderName = isSender
          ? (myNickname || user?.nickname || user?.username || 'Moi')
          : (contactResolvedName || data.sender || data.sender_name || 'Contact');

        // Mise à jour de l'interface
        setOpenChatIds(prev => prev.includes(conversationContactId) ? prev : [...prev, conversationContactId]);
        if (!isSender && typeof window !== 'undefined' && window.innerWidth <= 768) {
          setActiveChatId(prev => prev === 0 ? conversationContactId : prev);
        }

        const formattedTime = formatMessageTime(decryptedData.timestamp, decryptedData.time);
        const finalMsg: Message = { 
          ...decryptedData, 
          id: decryptedData.id,
          sender_id: senderId,
          senderId: senderId,
          receiver_id: isSender ? receiverId : user?.id,
          receiverId: isSender ? receiverId : user?.id,
          sender: finalSenderName,
          time: formattedTime,
          timestamp: decryptedData.timestamp || new Date().toISOString(),
          fileData: fileData || (decryptedData.type === 'file' && decryptedData.fileId ? decryptedData as unknown as FileDataPayload : undefined),
          _auth: authStatus,
          _authCode: opened.code,
          mid: opened.mid
        };

        setMessages(prev => {
          const currentMsgs = prev[conversationContactId] || [];
          if (finalMsg.id && currentMsgs.some(m => m.id === finalMsg.id)) {
            return prev;
          }
          return {
            ...prev,
            [conversationContactId]: [...currentMsgs, finalMsg]
          };
        });

        // Sauvegarde locale dans IndexedDB (Chiffré)
        if (myKeysRef.current) {
          saveToLocalCopy(conversationContactId, finalMsg);
        }

        // Accusé de réception ("remis") émis par la session destinataire vers le serveur
        if (!isSender && finalMsg.id) {
          newSocket.emit('message_delivered', {
            messageId: finalMsg.id,
            senderId: senderId,
            isPrivate: !!decryptedData.isPrivate
          });

          // Si la conversation est activement ouverte, visible et focalisée : accusé de lecture immédiat
          const isAppFocused = typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus();
          if (activeChatIdRef.current === senderId && isAppFocused) {
            newSocket.emit('message_read', {
              contactId: senderId,
              lastReadMessageId: finalMsg.id,
              isPrivate: !!decryptedData.isPrivate
            });
          }
        }

        // Message envoyé depuis une autre de nos sessions : synchronisation silencieuse
        // (pas de son, pas de wizz/wink rejoué, pas de notification).
        if (isSender) return;

        // Fenêtre détachée (client de bureau) : seule sa propre conversation la concerne.
        // Sons, wizz et notifications des autres contacts restent à la fenêtre principale
        // (sinon ils seraient rejoués une fois par fenêtre ouverte).
        if (DETACHED_CHAT_ID && conversationContactId !== DETACHED_CHAT_ID) return;

        // Déclenchement des actions spéciales si chiffré
        if (decryptedData.type === 'wink' && decryptedData.winkId) {
          handleSendWink(decryptedData.winkId, true, senderId);
        } else if (decryptedData.type === 'nudge') {
          handleNudge(true, senderId);
        } else if (!DETACHED_CHAT_ID) {
          // Le son « nouveau message » est joué par la fenêtre principale (pas de doublon).
          SoundManager.play('NEW_MESSAGE');
        }

        // --- GESTION DES NOTIFICATIONS (TOAST DESKTOP & SYSTÈME) ---
        const isAppVisible = typeof document !== 'undefined' && 
                             document.visibilityState === 'visible' && 
                             document.hasFocus();

        // Non lu tant que la conversation n'est pas affichée sous les yeux de l'utilisateur
        if (!(isAppVisible && activeChatIdRef.current === conversationContactId)) {
          setUnreadCounts(prev => ({ ...prev, [conversationContactId]: (prev[conversationContactId] || 0) + 1 }));
        }
        const isDesktop = typeof window !== 'undefined' && window.innerWidth > 768;
        const hasSystemPermission = typeof Notification !== 'undefined' && Notification.permission === 'granted';

        const decision = decideNotificationType({
          isSender,
          senderId,
          activeChatId: activeChatIdRef.current,
          isAppVisible,
          isDesktop,
          hasSystemPermission
        });

        // Aperçu en texte simple : les balises de mise en forme ([c=4]…[/c]) ne s'affichent pas
        // dans une notification ou un toast
        let previewText = stripPlusTags(decryptedData.text || '');
        if (decryptedData.type === 'file' && fileData) {
          previewText = tRef.current.notices.previewFile.replace('{name}', fileData.fileName || tRef.current.notices.fileDefaultName);
        } else if (decryptedData.audio || decryptedData.type === 'audio') {
          previewText = tRef.current.notices.previewVoice;
        } else if (decryptedData.type === 'wink') {
          previewText = tRef.current.notices.previewWink;
        } else if (decryptedData.type === 'nudge') {
          previewText = tRef.current.notices.previewNudge;
        }

        const contactAvatar = contactFromList?.avatar || (senderId === SYSTEM_BOT_ID ? SYSTEM_BOT_CONTACT.avatar : '/assets/usertiles/chess.png');

        if (decision === 'system') {
          showSystemNotification({
            title: `${stripPlusTags(finalSenderName)} - OpenWLM`,
            body: previewText,
            icon: contactAvatar,
            tag: `openwlm-chat-${senderId}`,
            // Voie Service Worker : le clic ouvre la conversation grâce à `senderId` (OPEN_CHAT)
            data: { senderId, url: `/?chat=${senderId}` },
            onClick: () => {
              setOpenChatIds(prev => prev.includes(senderId) ? prev : [...prev, senderId]);
              setActiveChatId(senderId);
            }
          });
        } else if (decision === 'in-app') {
          addToast({
            senderId,
            senderName: finalSenderName,
            avatar: contactAvatar,
            text: previewText,
            actionText: tRef.current.settings.toastAction
          });
        }

      });

      // Réception d'un Wizz
      newSocket.on('receive_wizz', (data) => {
        const senderId = data.senderId;
        // Fenêtre détachée : le wizz d'un autre contact est traité par la fenêtre principale.
        if (DETACHED_CHAT_ID && senderId !== DETACHED_CHAT_ID) return;
        setOpenChatIds(prev => prev.includes(senderId) ? prev : [...prev, senderId]);
        if (typeof window !== 'undefined' && window.innerWidth <= 768) {
          setActiveChatId(prev => (prev === 0 ? senderId : prev));
        }
        handleNudge(true, senderId);

        const isAppVisible = typeof document !== 'undefined' && 
                             document.visibilityState === 'visible' && 
                             document.hasFocus();
        const isDesktop = typeof window !== 'undefined' && window.innerWidth > 768;
        const hasSystemPermission = typeof Notification !== 'undefined' && Notification.permission === 'granted';

        const decision = decideNotificationType({
          isSender: false,
          senderId,
          activeChatId: activeChatIdRef.current,
          isAppVisible,
          isDesktop,
          hasSystemPermission
        });

        const contactFromList = contactsRef.current.find(c => c.id === senderId);
        const senderName = contactFromList ? (contactFromList.nickname || contactFromList.username) : 'Contact';
        const contactAvatar = contactFromList?.avatar || '/assets/usertiles/chess.png';

        if (decision === 'system') {
          showSystemNotification({
            title: `${stripPlusTags(senderName)} - OpenWLM`,
            body: `💥 [Wizz !]`,
            icon: contactAvatar,
            tag: `openwlm-chat-${senderId}`,
            // Voie Service Worker : le clic ouvre la conversation grâce à `senderId` (OPEN_CHAT)
            data: { senderId, url: `/?chat=${senderId}` },
            onClick: () => {
              setOpenChatIds(prev => prev.includes(senderId) ? prev : [...prev, senderId]);
              setActiveChatId(senderId);
            }
          });
        } else if (decision === 'in-app') {
          addToast({
            senderId,
            senderName,
            avatar: contactAvatar,
            text: `💥 [Wizz !]`,
            actionText: tRef.current.settings.toastAction
          });
        }
      });

      // Réception d'un Clin d'œil
      newSocket.on('receive_wink', (data) => {
        const senderId = data.senderId;
        setOpenChatIds(prev => prev.includes(senderId) ? prev : [...prev, senderId]);
        setActiveChatId(prev => (prev === 0 ? senderId : prev));
        handleSendWink(data.winkId, true, senderId);
      });

      // Synchronisation du Mode Privé
      // Le contact a changé SA préférence pour notre conversation (la mienne est inchangée)
      newSocket.on('private_mode_changed', (data: { senderId?: unknown; isPrivate?: unknown; effectivePrivate?: unknown; senderNickname?: string }) => {
        const senderId = Number(data?.senderId);
        if (!senderId) return;
        const isPrivate = !!data.isPrivate;
        const effective = data.effectivePrivate !== undefined ? !!data.effectivePrivate : isPrivate;
        const senderNickname = data.senderNickname;
        setContacts(prev => prev.map(c => c.id === senderId ? { ...c, their_private: isPrivate ? 1 : 0 } : c));

        const tr = tRef.current.notices;
        const systemMsg = systemLine(
          (isPrivate ? tr.privateContactOn : effective ? tr.privateContactOffStillPrivate : tr.privateContactOff).replace('{name}', stripPlusTags(senderNickname) || tRef.current.chat.unknownSender),
          { senderId: 0, receiverId: senderId }
        );
        setMessages(prev => ({ ...prev, [senderId]: [...(prev[senderId] || []), systemMsg] }));
      });

      // Ma préférence a changé depuis une autre de mes sessions
      newSocket.on('private_mode_self_sync', (data: { contactId?: unknown; isPrivate?: unknown }) => {
        const contactId = Number(data?.contactId);
        if (!contactId) return;
        setIsPrivateMode(prev => ({ ...prev, [contactId]: !!data.isPrivate }));
      });

      // WebRTC : Réception d'un appel
      newSocket.on('incoming_call', (data, ack?: (res: { ok: boolean; foreground?: boolean }) => void) => {
        console.log("Appel entrant de :", data.callerName);
        // Accusé de réception : c'est lui qui fait passer l'appelant à « ça sonne » (une connexion
        // fantôme d'un téléphone en veille ne répond pas, le serveur tente alors un réveil par Push)
        // `foreground` : une interface cachée (app Android en arrière-plan) ne peut pas sonner, le
        // serveur réveille alors aussi l'appareil par Push (écran d'appel natif)
        try { ack?.({ ok: true, foreground: document.visibilityState === 'visible' }); } catch { /* ancien serveur sans accusé */ }
        // L'application prend le relais : la notification Push d'appel (qui sonne en boucle)
        // de cet appelant est fermée, ainsi que l'écran d'appel de l'app Android
        closeCallPushNotifications(Number(data.caller));
        dismissNativeIncomingCall(Number(data.caller));
        const pendingAnswer = pendingNativeAnswerRef.current;
        if (pendingAnswer && pendingAnswer.callerId === Number(data.caller) && pendingAnswer.until > Date.now()) {
          pendingNativeAnswerRef.current = null;
          setAutoAnswerCallId(Number(data.caller));
        }
        // Déjà présenté (nouvelle remise au retour au premier plan) : rien à refaire
        if (activeCallIdRef.current === Number(data.caller)) return;
        // Déjà en appel avec quelqu'un d'autre : refus (l'appelant voit « refusé ») au lieu
        // d'écraser l'appel en cours dans le même composant
        if (activeCallIdRef.current) {
          newSocket.emit('call_reject', { target: Number(data.caller) });
          return;
        }

        // La signalisation est chiffrée E2EE : on la transmet BRUTE à <VideoCall/> qui la déchiffre.
        setCallSignal(data.signal);
        setActiveCallId(data.caller);
        setIsReceivingCall(true);
        setIsAudioOnly(!!data.audioOnly);

        // Alerte système : utile quand l'onglet est en arrière-plan (la sonnerie peut y être limitée).
        try {
          if (getSystemNotificationPermission() === 'granted') {
            showSystemNotification({
              title: `${stripPlusTags(data.callerName) || 'Contact'} — OpenWLM`,
              body: data.audioOnly ? t.videoCall.audioIncoming : t.videoCall.videoIncoming,
              icon: '/assets/openwlm_logo.png',
              tag: `openwlm-call-${data.caller}`,
              // Voie Service Worker : le clic ramène à la conversation de l'appelant
              data: { senderId: Number(data.caller) || 0, url: `/?chat=${Number(data.caller) || 0}` },
              onClick: () => { try { window.focus(); } catch { /* ignore */ } }
            });
          }
        } catch { /* ignore */ }
      });

      // Note : la signalisation WebRTC (webrtc_signal) est gérée dans <VideoCall />.
      // Changement de statut d'un contact
      newSocket.on('user_status_changed', (data) => {
        const contactId = Number(data.userId ?? data.id);
        if (!contactId) return;

        // Ne pas jouer le son pour la session de l'utilisateur connecté lui-même
        if (contactId === user?.id) {
          if (data.status) setMyStatus(data.status);
          return;
        }

        // Si la clé publique du contact est transmise (ex: après réinitialisation E2E)
        if (data.public_key) {
          try {
            const pubKey = typeof data.public_key === 'string' ? JSON.parse(data.public_key) : data.public_key;
            setPublicKeysCache(prev => ({ ...prev, [contactId]: pubKey }));
            calculatePublicKeyFingerprint(pubKey).then(fp => {
              if (!fp) return;
              setVerifiedContacts(prev => {
                const existing = prev[contactId];
                if (!existing) {
                  const nextRecord: VerifiedContactRecord = {
                    contactId,
                    fingerprint: fp,
                    verified: false,
                    seenAt: Date.now()
                  };
                  VerifiedContactsStorage.save(nextRecord);
                  return { ...prev, [contactId]: nextRecord };
                }
                if (existing.fingerprint && existing.fingerprint !== fp) {
                  console.warn(`[Security] La clé publique du contact ${contactId} a changé ! Réinitialisation du statut de vérification.`);
                  setKeyAlertContactId(contactId);
                  const nextRecord: VerifiedContactRecord = {
                    contactId,
                    fingerprint: fp,
                    verified: false,
                    seenAt: Date.now()
                  };
                  VerifiedContactsStorage.save(nextRecord);
                  return { ...prev, [contactId]: nextRecord };
                }
                return prev;
              });
            });
          } catch (e) {
            console.warn('[Security] Impossible de parser la clé publique reçue:', e);
          }
        }

        // NOTIFICATION DE CONNEXION : « Pseudo vient de se connecter » (même mécanique que
        // les messages : toast Aero au premier plan sur PC, notification système sinon).
        const knownContact = contactsRef.current.find(c => c.id === contactId);
        // Le serveur marque les vraies connexions (`signedIn`) : une mise à jour de profil ou un
        // état local périmé ne déclenchent plus de faux « vient de se connecter »
        const isSignIn = !!knownContact && data.signedIn === true;
        // (pas en fenêtre détachée : la fenêtre principale s'en charge, sans doublon)
        if (isSignIn && !DETACHED_CHAT_ID && Date.now() > signInQuietUntil) {
          const signInName = knownContact.nickname || knownContact.username;
          const signInAvatar = data.avatar || knownContact.avatar || '/assets/usertiles/chess.png';
          const signInDecision = decideNotificationType({
            isSender: false,
            senderId: contactId,
            activeChatId: activeChatIdRef.current,
            isAppVisible: typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus(),
            isDesktop: typeof window !== 'undefined' && window.innerWidth > 768,
            hasSystemPermission: typeof Notification !== 'undefined' && Notification.permission === 'granted'
          });
          if (signInDecision === 'system') {
            showSystemNotification({
              title: 'OpenWLM',
              body: `${stripPlusTags(signInName)} ${tRef.current.settings.toastSignedIn}`,
              icon: signInAvatar,
              tag: `openwlm-signin-${contactId}`,
              // Voie Service Worker : le clic ouvre la conversation grâce à `senderId` (OPEN_CHAT)
              data: { senderId: contactId, url: `/?chat=${contactId}` },
              onClick: () => {
                setOpenChatIds(prev => prev.includes(contactId) ? prev : [...prev, contactId]);
                setActiveChatId(contactId);
              }
            });
          } else if (signInDecision === 'in-app') {
            addToast({
              senderId: contactId,
              senderName: signInName,
              avatar: signInAvatar,
              text: '',
              actionText: tRef.current.settings.toastSignedIn
            });
          }
        }

        // Le contact a basculé son mode privé GLOBAL : on le signale dans la conversation
        // (l'état lui-même suit via contacts.global_private, persisté côté serveur).
        if (data.global_private !== undefined) {
          const known = contactsRef.current.find(c => c.id === contactId);
          if (known && known.global_private !== undefined && Number(known.global_private) !== Number(data.global_private)) {
            const on = Number(data.global_private) === 1;
            const name = known.nickname || known.username;
            const systemMsg = systemLine(
              (on ? tRef.current.notices.privateGlobalContactOn : tRef.current.notices.privateGlobalContactOff).replace('{name}', stripPlusTags(name)),
              { senderId: 0, receiverId: contactId }
            );
            setMessages(prev => (prev[contactId] ? { ...prev, [contactId]: [...prev[contactId], systemMsg] } : prev));
          }
        }

        setContacts(prev => {
          const prevContact = prev.find(c => c.id === contactId);
          if (prevContact) {
            const isNowOnline = data.status && data.status !== 'offline';
            const wasOffline = prevContact.status === 'offline';
            if (isNowOnline && wasOffline) {
              console.log(`[Audio] Contact connecté (${prevContact.nickname || prevContact.username}) -> online.mp3`);
              SoundManager.play('ONLINE');
            }
            if (data.global_private !== undefined) {
               prevContact.global_private = data.global_private;
            }
          }
          return prev.map(c => c.id === contactId ? { ...c, ...data, id: contactId } : c);
        });
      });

      // Invitation acceptée
      newSocket.on('contact_accepted', () => {
        refreshData();
      });

      // --- ÉVÉNEMENTS JEUX & ACTIVITÉS (MORPION) ---
      newSocket.on('game_invite_received', (data: { from: number; fromName: string; gameType: string }) => {
        setIncomingGameInvite(data);
        try { SoundManager.play('ONLINE'); } catch {}
      });

      newSocket.on('game_started', (data: { opponentId: number; opponentName: string; mySymbol?: string; myColor?: 'white' | 'black' | 'red' | 'yellow'; isMyTurn: boolean; gameType: string }) => {
        setIncomingGameInvite(null);
        setOutgoingGameInvite(null);
        setActiveGame(data);
        setIsGameMinimized(false);
        setGameSummary({
          isMyTurn: data.isMyTurn,
          myScore: 0,
          opponentScore: 0,
          winner: null
        });
      });

      newSocket.on('game_declined', (data: { from: number; fromName: string }) => {
        setOutgoingGameInvite(null);
        notify(tRef.current.notices.gameDeclined.replace('{name}', stripPlusTags(data.fromName)));
      });

      newSocket.on('game_user_offline', () => {
        setOutgoingGameInvite(null);
        notify(tRef.current.notices.gameContactOffline);
      });

      // Réception d'une mise à jour de statut de message (remis)
      newSocket.on('message_status_updated', (data: { contactId: number; messageId: number; status: 'delivered' | 'read' }) => {
        const { contactId, messageId, status } = data || {};
        if (!contactId || !messageId) return;

        setMessages(prev => {
          const list = prev[contactId];
          if (!list) return prev;
          let changed = false;
          const updated = list.map(m => {
            if (m.id === messageId) {
              // Ne pas rétrograder si déjà marqué 'read'
              if (m.delivery_status === 'read' && status === 'delivered') return m;
              if (m.delivery_status !== status) {
                changed = true;
                return { ...m, delivery_status: status };
              }
            }
            return m;
          });
          return changed ? { ...prev, [contactId]: updated } : prev;
        });
      });

      // Réception d'un accusé de lecture groupé (curseur de lecture)
      newSocket.on('conversation_read', (data: { contactId: number; lastReadMessageId: number; byMe?: boolean }) => {
        const { contactId, lastReadMessageId, byMe } = data || {};
        if (!contactId || !lastReadMessageId) return;
        // Lue sur un autre de nos appareils : ses notifications disparaissent aussi ici
        if (byMe) clearChatAlertsRef.current(contactId);

        setMessages(prev => {
          const list = prev[contactId];
          if (!list) return prev;
          let changed = false;
          const updated = list.map(m => {
            const mId = typeof m.id === 'number' ? m.id : 0;
            // Lu par le contact : mes messages envoyés ; lu par moi ailleurs : ceux reçus de lui
            const fromContact = (m.sender_id || m.senderId) === contactId;
            if (fromContact !== !!byMe) return m;
            if (mId && mId <= lastReadMessageId && m.delivery_status !== 'read') {
              changed = true;
              return { ...m, delivery_status: 'read' as const };
            }
            return m;
          });
          return changed ? { ...prev, [contactId]: updated } : prev;
        });
      });

      // Retour au premier plan : une page suspendue dont la connexion a survécu n'a pas été
      // reconnectée, donc pas reçu l'appel en attente → on le redemande au serveur
      const onForeground = () => {
        if (document.visibilityState === 'visible' && newSocket.connected) newSocket.emit('call_resync');
      };
      document.addEventListener('visibilitychange', onForeground);
      window.addEventListener('pageshow', onForeground);

      // Retour au premier plan ou du réseau : la connexion répond-elle encore ? Après une veille
      // ou un changement de réseau, elle peut paraître ouverte sans plus rien transmettre (cf.
      // forceSocketReconnect) ; on le vérifie par un aller-retour (diag_ping, avec accusé) au
      // lieu d'attendre jusqu'à 85 s que Socket.IO s'en aperçoive
      let lastLivenessCheck = 0;
      const checkLiveness = () => {
        if (document.visibilityState !== 'visible') return;
        const now = Date.now();
        if (now - lastLivenessCheck < 2000) return; // visibilitychange + pageshow + online ensemble
        lastLivenessCheck = now;
        if (!newSocket.connected) {
          if (!newSocket.active) newSocket.connect();
          return;
        }
        newSocket.timeout(LIVENESS_TIMEOUT_MS).emit('diag_ping', (err: Error | null) => {
          if (err && newSocket.connected) forceSocketReconnect(newSocket);
        });
      };
      document.addEventListener('visibilitychange', checkLiveness);
      window.addEventListener('pageshow', checkLiveness);
      window.addEventListener('online', checkLiveness);

      setSocket(newSocket);
      return () => {
        document.removeEventListener('visibilitychange', onForeground);
        window.removeEventListener('pageshow', onForeground);
        document.removeEventListener('visibilitychange', checkLiveness);
        window.removeEventListener('pageshow', checkLiveness);
        window.removeEventListener('online', checkLiveness);
        if (sessionRetryTimer) clearTimeout(sessionRetryTimer);
        newSocket.disconnect();
      };
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- socket créé une fois par compte ; les gestionnaires lisent l'état à jour par des refs
  }, [user?.id]);

  /**
   * CHARGEMENT DE L'HISTORIQUE DU CHAT ACTIF SI NON CHARGÉ + ACCUSÉ DE LECTURE AUTOMATIQUE
   */
  useEffect(() => {
    if (user && myKeys && activeChatId !== 0 && (!messages[activeChatId] || messages[activeChatId].length === 0)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- chargement asynchrone de l'historique à l'ouverture d'une conversation
      loadChatHistory(activeChatId);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- ne pas recharger l'historique à chaque nouveau message ni à chaque objet de clés
  }, [activeChatId, user, !!myKeys, loadChatHistory]);

  // Émission de l'accusé de lecture lorsque la conversation est active et des messages sont présents
  useEffect(() => {
    if (!socket || !user || activeChatId === 0 || activeChatId === SYSTEM_BOT_ID) return;
    // Fenêtre réduite ou autre onglet au premier plan : rien n'a été lu (l'expéditeur voyait
    // « lu » alors que l'onglet clignotait encore) ; l'accusé partira au retour (focusTick)
    if (typeof document !== 'undefined' && (document.visibilityState !== 'visible' || !document.hasFocus())) return;
    // Conversation sous les yeux : ses notifications (système, Android, toasts) n'ont plus lieu d'être
    clearChatAlerts(activeChatId);
    const currentMsgs = messages[activeChatId] || [];
    if (currentMsgs.length === 0) return;

    // Trouver le dernier message reçu depuis ce contact
    let maxContactMsgId = 0;
    let isMsgPrivate = false;
    for (let i = currentMsgs.length - 1; i >= 0; i--) {
      const m = currentMsgs[i];
      const sId = m.sender_id || m.senderId;
      if (sId === activeChatId && typeof m.id === 'number') {
        maxContactMsgId = Math.max(maxContactMsgId, m.id);
        if (m.isPrivate) isMsgPrivate = true;
      }
    }

    if (maxContactMsgId > 0) {
      const isPriv = !!effectivePrivateModes[activeChatId] || isMsgPrivate;
      socket.emit('message_read', {
        contactId: activeChatId,
        lastReadMessageId: maxContactMsgId,
        isPrivate: isPriv
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- accusé de lecture relancé au nombre de messages de la conversation active, pas à chaque message ailleurs
  }, [activeChatId, messages[activeChatId]?.length, socket, user, effectivePrivateModes, focusTick, clearChatAlerts]);

  /**
   * RÉCUPÉRATION DE LA CLÉ PUBLIQUE D'UN CONTACT (Cache-first)
   * Intègre la vérification d'empreinte locale et la détection automatique de changement de clé.
   */
  const getPublicKey = async (contactId: number, forceRefresh = false) => {
    if (!forceRefresh && publicKeysCache[contactId]) return publicKeysCache[contactId];
    try {
      const res = await axios.get(`/api/user/${contactId}/public-key`);
      if (res.data && res.data.publicKey) {
        const pubKey = res.data.publicKey;
        setPublicKeysCache(prev => ({ ...prev, [contactId]: pubKey }));

        // Calcul de l'empreinte cryptographique locale
        calculatePublicKeyFingerprint(pubKey).then(fp => {
          if (!fp) return;
          setVerifiedContacts(prev => {
            const existing = prev[contactId];
            if (!existing) {
              // Premier contact : on enregistre l'empreinte connue, statut non vérifié par défaut
              const nextRecord: VerifiedContactRecord = {
                contactId,
                fingerprint: fp,
                verified: false,
                seenAt: Date.now()
              };
              VerifiedContactsStorage.save(nextRecord);
              return { ...prev, [contactId]: nextRecord };
            }

            // Détection automatique de changement de clé publique
            if (existing.fingerprint && existing.fingerprint !== fp) {
              console.warn(`[Security Alert] Clé publique modifiée pour le contact ${contactId}! Empreinte précédente: ${existing.fingerprint}, Nouvelle: ${fp}`);
              // Règle stricte : retrait automatique du statut vérifié + déclenchement d'alerte visible
              setKeyAlertContactId(contactId);
              const nextRecord: VerifiedContactRecord = {
                contactId,
                fingerprint: fp,
                verified: false,
                seenAt: Date.now()
              };
              VerifiedContactsStorage.save(nextRecord);
              return {
                ...prev,
                [contactId]: nextRecord
              };
            }

            return prev;
          });
        }).catch(console.error);

        return pubKey;
      }
    } catch { 
      console.warn("Impossible de récupérer la clé publique pour l'ID:", contactId); 
    }
    return null;
  };
  // Mise à jour après chaque rendu (version courante de getPublicKey et de son cache)
  useEffect(() => { getPublicKeyRef.current = getPublicKey; });

  // ---- ENVOI AVEC ACCUSÉ, ÉCHEC VISIBLE ET RENVOI ------------------------------------
  // Payload en clair des messages non envoyés (mémoire uniquement) pour pouvoir les renvoyer.
  const resendInfoRef = useRef<Map<string, { contactId: number; payload: unknown; type: string; mid?: string }>>(new Map());

  const markSendFailed = (chatId: number, clientMsgId: string, failed: NonNullable<Message['_failed']>, reason?: string) => {
    setMessages(prev => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map(m => m.clientMsgId === clientMsgId
        ? { ...m, _isPending: false, _failed: failed, _failReason: reason }
        : m)
    }));
  };

  /**
   * Envoie un message déjà scellé et suit l'accusé du serveur. En cas de refus (mode
   * privé + contact hors ligne, limite de débit…), de délai dépassé ou de socket
   * déconnectée, le message est marqué « Non envoyé » au lieu de rester en attente.
   */
  const deliverSealedMessage = (
    chatId: number,
    clientMsgId: string,
    msgData: Record<string, unknown>,
    localMsg: Message,
    plainPayload: unknown,
    type: string
  ) => {
    // On mémorise le mid de l'enveloppe : un renvoi le réutilisera pour que le serveur
    // puisse dédupliquer (idempotent) et que le destinataire écarte une seconde copie.
    let envelopeMid: string | undefined;
    try {
      const parsed = JSON.parse(String(msgData.text));
      if (parsed && typeof parsed.mid === 'string') envelopeMid = parsed.mid;
    } catch { /* pas d'enveloppe : rien à mémoriser */ }
    resendInfoRef.current.set(clientMsgId, { contactId: chatId, payload: plainPayload, type, mid: envelopeMid });

    if (JSON.stringify(msgData).length > MAX_SOCKET_MESSAGE_CHARS) {
      resendInfoRef.current.delete(clientMsgId); // renvoyer ne servirait à rien
      markSendFailed(chatId, clientMsgId, 'too_large');
      return;
    }
    const s = socket;
    if (!s) {
      markSendFailed(chatId, clientMsgId, 'error', t.chat.sendFailedNetwork);
      return;
    }

    // Connexion en cours de rétablissement (retour de veille, changement de réseau) : le
    // message reste « en cours » et part dès la reconnexion, au lieu d'échouer aussitôt
    const whenConnected = (send: () => void) => {
      if (s.connected) { send(); return; }
      const onConnect = () => { clearTimeout(timer); send(); };
      const timer = setTimeout(() => {
        s.off('connect', onConnect);
        markSendFailed(chatId, clientMsgId, 'error', t.chat.sendFailedNetwork);
      }, SEND_WAIT_CONNECTION_MS);
      s.once('connect', onConnect);
      if (!s.active) s.connect();
    };

    const attempt = (retriesLeft: number) => whenConnected(() => {
      s.timeout(SEND_ACK_TIMEOUT_MS).emit('send_message', msgData, (err: Error | null, ack?: { success?: boolean; id?: number | string; timestamp?: string; code?: string; error?: string; isPrivate?: boolean }) => {
        if (err && retriesLeft > 0) {
          // Pas d'accusé : connexion très probablement muette. Reconnexion forcée puis nouvel
          // envoi du même message (même mid : le serveur et le destinataire dédupliquent)
          if (s.connected) forceSocketReconnect(s);
          attempt(retriesLeft - 1);
          return;
        }
        if (err || !ack?.success || ack.id === undefined || ack.id === null) {
          const failed = ack?.code === 'RECIPIENT_OFFLINE_PRIVATE' ? 'offline_private' : 'error';
          markSendFailed(chatId, clientMsgId, failed, err ? t.chat.sendFailedNetwork : ack?.error);
          return;
        }
        resendInfoRef.current.delete(clientMsgId);
        // isPrivate (décidé par le serveur) : un message privé confirmé reste reconnu comme tel
        const confirmed: Message = { ...localMsg, id: ack.id, isPrivate: ack.isPrivate === true, _isPending: false, _failed: undefined, _failReason: undefined, timestamp: ack.timestamp || localMsg.timestamp };
        setMessages(prev => ({
          ...prev,
          [chatId]: (prev[chatId] || []).map(m => m.clientMsgId === clientMsgId
            ? { ...m, id: ack.id, isPrivate: ack.isPrivate === true, _isPending: false, _failed: undefined, _failReason: undefined, timestamp: ack.timestamp || m.timestamp }
            : m)
        }));
        if (myKeysRef.current) {
          saveToLocalCopy(chatId, confirmed);
        }
      });
    });
    attempt(SEND_AUTO_RETRIES);
  };

  /** Renvoie un message « Non envoyé » en réutilisant le mid d'origine (le serveur déduplique). */
  // Rappels stables (le journal est mémoïsé) : ils lisent la dernière version via une ref
  const resendRef = useRef<(chatId: number, clientMsgId: string) => Promise<void>>(async () => {});
  const assistantActionRef = useRef<(action: 'emo' | 'wizz' | 'sons' | 'morpion' | 'puissance4' | 'help') => void>(() => {});
  const onResendStable = useCallback((chatId: number, clientMsgId: string) => resendRef.current(chatId, clientMsgId), []);
  const onAssistantActionStable = useCallback((action: 'emo' | 'wizz' | 'sons' | 'morpion' | 'puissance4' | 'help') => assistantActionRef.current(action), []);
  const onPlayWinkStable = useCallback((winkId: string) => { setActiveWink(winkId); setWinkCounter(c => c + 1); }, [setActiveWink, setWinkCounter]);

  const handleResendMessage = async (chatId: number, clientMsgId: string) => {
    const info = resendInfoRef.current.get(clientMsgId);
    const localMsg = (messages[chatId] || []).find(m => m.clientMsgId === clientMsgId);
    if (!info || !localMsg) return;
    try {
      const contactPubKey = await getPublicKey(info.contactId);
      if (!contactPubKey) throw new Error('Clé publique du contact indisponible');
      const envelope = await sealForContact(info.payload, info.contactId, contactPubKey, info.mid);
      seenMidsRef.current.add(envelope.mid);
      const msgData = {
        senderId: user?.id,
        receiverId: info.contactId,
        text: JSON.stringify(envelope),
        style: null,
        audio: null,
        type: info.type,
        isPrivate: !!effectivePrivateModes[info.contactId]
      };
      const retried: Message = { ...localMsg, mid: envelope.mid, _isPending: true, _failed: undefined, _failReason: undefined, timestamp: new Date().toISOString() };
      setMessages(prev => ({
        ...prev,
        [chatId]: (prev[chatId] || []).map(m => m.clientMsgId === clientMsgId ? retried : m)
      }));
      deliverSealedMessage(chatId, clientMsgId, msgData, retried, info.payload, info.type);
    } catch (e) {
      console.error('Échec du renvoi:', e);
      markSendFailed(chatId, clientMsgId, 'error', e instanceof Error ? e.message : undefined);
    }
  };

  /**
   * Action utilisateur : basculer le statut vérifié localement
   */
  useEffect(() => { resendRef.current = handleResendMessage; });

  const handleToggleContactVerification = (contactId: number, currentFp: string) => {
    setVerifiedContacts(prev => {
      const existing = prev[contactId];
      const willBeVerified = !existing?.verified;
      const updatedRecord: VerifiedContactRecord = {
        contactId,
        fingerprint: currentFp || existing?.fingerprint || '',
        verified: willBeVerified,
        verifiedAt: willBeVerified ? Date.now() : undefined,
        seenAt: Date.now()
      };
      VerifiedContactsStorage.save(updatedRecord);
      return {
        ...prev,
        [contactId]: updatedRecord
      };
    });
    // Fermer l'alerte si l'utilisateur a réexaminé et validé la clé
    if (keyAlertContactId === contactId) {
      setKeyAlertContactId(null);
    }
  };

  /**
   * Ouvre la modale de safety number pour un contact
   */
  const handleOpenSafetyModal = async (contactId: number) => {
    setSafetyModalContactId(contactId);
    setShowSafetyModal(true);

    // Calculer mon empreinte locale
    if (myKeys?.publicKeyJwk) {
      calculatePublicKeyFingerprint(myKeys.publicKeyJwk)
        .then(fp => setMyFingerprint(fp))
        .catch(console.error);
    } else {
      setMyFingerprint('');
    }

    const pubKey = await getPublicKey(contactId, true);
    if (pubKey) {
      const fp = await calculatePublicKeyFingerprint(pubKey);
      setActiveFingerprint(fp);
    } else {
      setActiveFingerprint('');
    }
  };

  // Récupérer et vérifier la clé publique du contact actif à l'ouverture de la conversation
  useEffect(() => {
    if (activeChatId && activeChatId !== SYSTEM_BOT_ID) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- récupération asynchrone de la clé publique du contact actif
      getPublicKey(activeChatId);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- une fois par changement de conversation (getPublicKey change à chaque rendu)
  }, [activeChatId]);

  /**
   * ENVOI D'UN MESSAGE TEXTE
   */
  // Liste d'aide des commandes, affichée pendant la saisie de « /… »
  const commandHelper = activeChatId !== 0 ? commandSuggestions(inputText, appPrefs.messages.quickTexts) : null;

  const handleSendMessage = async () => {
    const raw = inputText;
    if (!raw.trim()) return;
    sentHistory.remember(raw);
    const isBotCommand = activeChatId === SYSTEM_BOT_ID && isTestContactCommand(raw);
    let outgoing = raw;
    let action = false;
    if (!isBotCommand && raw.startsWith('/')) {
      const result = await runChatCommand(raw, {
        chatId: activeChatId,
        contacts,
        openChatIds,
        quickTexts: appPrefs.messages.quickTexts,
        texts: t.extras,
        clearInput: () => setInputText(''),
        clearConversation: (chatId) => setMessages(prev => ({ ...prev, [chatId]: [] })),
        setStatus: (status) => { setMyStatus(status); savePreferredStatus(user?.id, status); syncProfile({ status }); },
        setNickname: (nickname) => { setMyNickname(nickname); syncProfile({ nickname }); },
        setPsm: (psm) => { setMyPSM(psm); syncProfile({ psm }); },
        sendText: (chatId, text) => sendTextToChat(chatId, text),
        signOut: handleLogout,
        openHelp: () => setShowHelp(true)
      });
      if (!result) return; // commande exécutée, ou erreur affichée
      outgoing = result.text;
      action = !!result.action;
    }

    // --- INTERCEPTION DE L'ASSISTANT OPENWLM (TESTS LOCAUX 100% CLIENT) ---
    if (activeChatId === SYSTEM_BOT_ID) {
      const userText = outgoing;
      const nowIso = new Date().toISOString();
      const formattedTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      const userMsg: Message = {
        senderId: user?.id,
        receiverId: SYSTEM_BOT_ID,
        sender: myNickname || user?.nickname || 'Moi',
        text: userText,
        style: { ...fontSettings },
        time: formattedTime,
        timestamp: nowIso
      };

      setMessages(prev => ({
        ...prev,
        [SYSTEM_BOT_ID]: [...(prev[SYSTEM_BOT_ID] || []), userMsg]
      }));
      setInputText('');

      const lower = userText.trim().toLowerCase();
      if (lower === '/help' || lower === '/?' || lower === 'aide') {
        handleAssistantAction('help');
        return;
      }
      if (lower === '/wizz') {
        handleNudge(false);
        return;
      }
      if (lower === '/sons' || lower === '/sound' || lower === '/audio') {
        handleAssistantAction('sons');
        return;
      }
      if (lower === '/emo' || lower === '/emoticones' || lower === '/emojis') {
        handleAssistantAction('emo');
        return;
      }
      if (lower === '/morpion' || lower === '/game' || lower === '/jeu') {
        handleAssistantAction('morpion');
        return;
      }
      if (lower === '/p4' || lower === '/puissance4' || lower === '/connect4') {
        handleAssistantAction('puissance4');
        return;
      }

      // Écho normal
      setTimeout(() => {
        try { SoundManager.play('NEW_MESSAGE'); } catch {}

        let echoNotice = t.bot.echo.replace('{text}', userText);
        const hasCustomEmo = myCustomEmoticons.some(e => userText.includes(e.shortcut));
        if (hasCustomEmo) {
          echoNotice += t.bot.echoCustomEmoticon;
        }

        setMessages(prev => ({
          ...prev,
          [SYSTEM_BOT_ID]: [
            ...(prev[SYSTEM_BOT_ID] || []),
            {
              senderId: SYSTEM_BOT_ID,
              receiverId: user?.id,
              sender: 'OpenWLM',
              text: echoNotice,
              time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              timestamp: new Date().toISOString()
            }
          ]
        }));

        const isAppVisible = typeof document !== 'undefined' && 
                             document.visibilityState === 'visible' && 
                             document.hasFocus();
        const isDesktop = typeof window !== 'undefined' && window.innerWidth > 768;
        const hasSystemPermission = typeof Notification !== 'undefined' && Notification.permission === 'granted';

        const botDecision = decideNotificationType({
          isSender: false,
          senderId: SYSTEM_BOT_ID,
          activeChatId: activeChatIdRef.current,
          isAppVisible,
          isDesktop,
          hasSystemPermission
        });

        if (botDecision === 'system') {
          showSystemNotification({
            title: `OpenWLM Bot`,
            body: echoNotice,
            icon: SYSTEM_BOT_CONTACT.avatar,
            tag: `openwlm-chat-${SYSTEM_BOT_ID}`,
            onClick: () => {
              setOpenChatIds(prev => prev.includes(SYSTEM_BOT_ID) ? prev : [...prev, SYSTEM_BOT_ID]);
              setActiveChatId(SYSTEM_BOT_ID);
            }
          });
        } else if (botDecision === 'in-app') {
          addToast({
            senderId: SYSTEM_BOT_ID,
            senderName: 'OpenWLM Bot',
            avatar: SYSTEM_BOT_CONTACT.avatar,
            text: echoNotice,
            actionText: t.settings.toastAction
          });
        }
      }, 400);
      return;
    }

    if (await sendTextToChat(activeChatId, outgoing, action)) setInputText('');
  };

  /** Envoi chiffré d'un message texte à un contact (saisie normale, /me, /all, textes rapides). */
  const sendTextToChat = async (chatId: number, text: string, action = false): Promise<boolean> => {
    if (!socket) { console.error("Socket non prêt"); return false; }
    if (!myKeys) { console.error("Clés E2E non prêtes"); return false; }
    
    // On récupère la clé publique du destinataire pour le chiffrement E2E
    const contactPubKey = await getPublicKey(chatId);
    if (!contactPubKey) {
      notify(t.notices.contactNeverConnected, { icon: '⚠️' });
      return false;
    }

    try {
      // Détecter les émoticônes personnalisées utilisées dans le message (Moindre privilège V1)
      const customEmoticonsToSend: Record<string, CustomEmoticonPayload> = {};
      for (const emo of myCustomEmoticons) {
        if (emo.keyBase64 && text.includes(emo.shortcut)) {
          customEmoticonsToSend[emo.shortcut] = {
            assetId: emo.id,
            key: emo.keyBase64,
            mime: emo.mimeType,
            width: emo.width,
            height: emo.height,
            animated: emo.isAnimated
          };
        }
      }

      // Texte brut : React l'affiche littéralement ; l'échapper ici faisait apparaître « &amp; »
      const unencryptedPayload: { text: string; sender: string; style: FontSettings; type: string; action?: boolean; customEmoticons?: Record<string, CustomEmoticonPayload> } = { 
        text, 
        sender: myNickname, 
        style: { ...fontSettings }, 
        type: 'text' 
      };
      // /me : message d'action (« * Pseudo texte »)
      if (action) unencryptedPayload.action = true;

      if (Object.keys(customEmoticonsToSend).length > 0) {
        unencryptedPayload.customEmoticons = customEmoticonsToSend;
      }
      
      // Chiffrement du message
      const e2eData = await sealForContact(unencryptedPayload, chatId, contactPubKey);

      const msgData = { 
        senderId: user?.id, 
        receiverId: chatId, 
        text: JSON.stringify(e2eData), 
        style: null, 
        audio: null, 
        type: 'text',
        isPrivate: !!effectivePrivateModes[chatId]
      };
      
      const clientMsgId = 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      const nowIso = new Date().toISOString();
      const formattedTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      // Ajout local immédiat pour la fluidité (optimistic UI)
      seenMidsRef.current.add(e2eData.mid);
      const myLocalMsg: Message = { 
        ...unencryptedPayload, 
        id: clientMsgId,
        mid: e2eData.mid,
        _auth: 'verified',
        clientMsgId,
        senderId: user?.id,
        sender_id: user?.id,
        receiverId: chatId,
        receiver_id: chatId,
        sender: myNickname || user?.nickname || 'Moi', 
        time: formattedTime,
        timestamp: nowIso,
        _isPending: true,
        customEmoticons: Object.keys(customEmoticonsToSend).length > 0 ? customEmoticonsToSend : undefined
      };

      setMessages(prev => ({ 
        ...prev, 
        [chatId]: [...(prev[chatId] || []), myLocalMsg] 
      }));

      deliverSealedMessage(chatId, clientMsgId, msgData, myLocalMsg, unencryptedPayload, 'text');
      return true;

    } catch (e) {
      console.error("Échec du chiffrement:", e);
      notify(e instanceof Error && e.message === t.chat.signingKeyMissing ? e.message : t.notices.encryptFailed, { icon: '⚠️' });
      return false;
    }
  };

  /**
   * ENVOI D'UN FICHIER CHIFFRÉ DE BOUT EN BOUT (E2EE)
   * Fichier chiffré stocké sur le serveur, accessible pendant 4H maximum via URL + Token
   * Déchiffré localement dans le navigateur du destinataire avec sa clé privée RSA
   */
  const formatFileSize = (bytes: number): string => {
    if (!bytes || bytes === 0) return '0 o';
    if (bytes < 1024) return `${bytes} o`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  };

  const getExtensionForMime = (mime: string): string => {
    const mimeLower = (mime || '').toLowerCase();
    if (mimeLower === 'image/png') return 'png';
    if (mimeLower === 'image/jpeg' || mimeLower === 'image/jpg') return 'jpg';
    if (mimeLower === 'image/webp') return 'webp';
    if (mimeLower === 'image/gif') return 'gif';
    if (mimeLower === 'image/bmp') return 'bmp';
    if (mimeLower === 'image/svg+xml') return 'svg';
    if (mimeLower === 'image/tiff') return 'tiff';
    const parts = mimeLower.split('/');
    return parts[1] ? parts[1].replace('+xml', '') : 'png';
  };

  /**
   * ENVOI D'UN FICHIER CHIFFRÉ DE BOUT EN BOUT (E2EE)
   * Chiffré localement avec AES-256-GCM + enveloppe RSA-OAEP
   * Réutilisé pour le sélecteur de fichier et le collage direct de captures d'écran
   */
  const sendFile = useCallback(async (file: File): Promise<void> => {
    if (!file) return;
    if (!socket) { notify(t.notices.notConnected, { icon: '⚠️' }); return; }
    if (!myKeys) { notify(t.notices.keysNotReady, { icon: '⚠️' }); return; }
    if (!activeChatId) { notify(t.notices.selectContact); return; }
    if (activeChatId === SYSTEM_BOT_ID) {
      notify(t.notices.botNoFiles);
      return;
    }

    const MAX_SIZE = 100 * 1024 * 1024; // 100 Mo max
    if (file.size > MAX_SIZE) {
      notify(t.notices.fileTooLarge, { icon: '⚠️' });
      return;
    }

    const contactPubKey = await getPublicKey(activeChatId);
    if (!contactPubKey) {
      notify(t.notices.contactNeverConnectedFiles, { icon: '⚠️' });
      return;
    }

    const chatId = activeChatId;
    const uploadId = 'u_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const abort = new AbortController();
    uploadAbortRef.current.set(uploadId, abort);
    const updateUpload = (patch: Partial<FileUpload>) =>
      setFileUploads(prev => prev.map(u => (u.id === uploadId ? { ...u, ...patch } : u)));
    setFileUploads(prev => [...prev, { id: uploadId, chatId, fileName: file.name, phase: 'encrypting', progress: null }]);

    try {
      // 1. Lire le fichier sous forme binaire
      const fileBuffer = await file.arrayBuffer();

      // 2. Chiffrer le fichier avec AES-GCM 256 bits et envelopper la clé AES avec RSA-OAEP
      const { encryptedBlob, fileKeys } = await encryptFileBinary(fileBuffer, contactPubKey, myKeys.publicKeyJwk);
      // Annulé pendant le chiffrement : rien n'est envoyé
      if (abort.signal.aborted) return;

      // 3. Téléverser le blob chiffré sur le serveur (Zero-Knowledge)
      // Champs AVANT le fichier : le serveur vérifie le destinataire et le quota avant d'écrire
      // le moindre octet sur son disque
      const formData = new FormData();
      formData.append('receiverId', chatId.toString());
      formData.append('originalName', file.name);
      formData.append('fileType', file.type || 'application/octet-stream');
      formData.append('file', encryptedBlob, file.name);

      // Auth via le cookie HttpOnly (user.token est souvent absent : le login ne renvoie
      // le JWT qu'en cookie). Ne jamais envoyer « Bearer undefined » → 403 côté serveur.
      const speed = createSpeedMeter();
      let lastPaint = 0;
      updateUpload({ phase: 'uploading', progress: { loaded: 0, total: encryptedBlob.size, rate: null } });
      const res = await axios.post('/api/files/upload', formData, {
        headers: {
          ...(user?.token ? { Authorization: `Bearer ${user.token}` } : {}),
          'Content-Type': 'multipart/form-data'
        },
        signal: abort.signal,
        onUploadProgress: (event) => {
          const now = performance.now();
          const rate = speed(event.loaded, now);
          const total = event.total || encryptedBlob.size;
          const done = event.loaded >= total;
          // Au plus ~5 rafraîchissements par seconde : le débit ne saute pas à chaque paquet
          if (!done && now - lastPaint < 200) return;
          lastPaint = now;
          updateUpload({ phase: done ? 'finishing' : 'uploading', progress: { loaded: event.loaded, total, rate } });
        }
      });

      if (!res.data.success) {
        throw new Error(res.data.error || "Erreur serveur lors de l'envoi du fichier.");
      }

      // 4. Préparer le payload E2EE contenant les métadonnées et clés de déchiffrement
      const senderDisplayName = myNickname || user?.nickname || user?.username || 'Moi';
      const filePayload: FileDataPayload = {
        type: 'file',
        fileId: res.data.fileId,
        token: res.data.token,
        downloadUrl: res.data.downloadUrl,
        expiresAt: res.data.expiresAt,
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type || 'application/octet-stream',
        fileKeys,
        sender: senderDisplayName,
        senderId: user?.id
      };

      const e2eData = await sealForContact(filePayload, chatId, contactPubKey);

      const msgData = {
        senderId: user?.id,
        receiverId: chatId,
        text: JSON.stringify(e2eData),
        style: null,
        audio: null,
        type: 'file',
        isPrivate: !!effectivePrivateModes[chatId]
      };

      const clientMsgId = 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      const nowIso = new Date().toISOString();
      const formattedTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      const myLocalMsg: Message = {
        id: clientMsgId,
        clientMsgId,
        senderId: user?.id,
        sender_id: user?.id,
        receiverId: chatId,
        receiver_id: chatId,
        sender: senderDisplayName,
        text: t.notices.fileLabel.replace('{name}', file.name),
        type: 'file',
        fileData: filePayload,
        time: formattedTime,
        timestamp: nowIso,
        _isPending: true
      };

      setMessages(prev => ({
        ...prev,
        [chatId]: [...(prev[chatId] || []), myLocalMsg]
      }));

      deliverSealedMessage(chatId, clientMsgId, msgData, myLocalMsg, filePayload, 'file');
    } catch (err: unknown) {
      // Annulé par l'utilisateur (bouton « Annuler » de la barre) : pas de message d'erreur
      if (abort.signal.aborted || axios.isCancel(err)) return;
      console.error("Erreur lors de l'envoi du fichier:", err);
      const axiosErr = err as { response?: { status?: number; data?: { error?: string } }; message?: string };
      const serverError = axiosErr.response?.data?.error;
      if (axiosErr.response?.status === 413 || (serverError && /100\s*Mo|taille|large/i.test(serverError))) {
        notify(t.notices.fileTooLarge, { icon: '⚠️' });
      } else if (axiosErr.response) {
        notify(t.notices.fileSendFailed.replace('{reason}', serverErrorText(err, t, language, t.notices.fileSendError)), { icon: '⚠️' });
      } else {
        notify(t.notices.fileSendError, { icon: '⚠️' });
      }
    } finally {
      uploadAbortRef.current.delete(uploadId);
      setFileUploads(prev => prev.filter(u => u.id !== uploadId));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- fonctions recréées à chaque rendu : les ajouter recréerait ce callback à chaque rendu
  }, [socket, myKeys, activeChatId, user, myNickname, effectivePrivateModes]);

  const cancelUpload = useCallback((uploadId: string) => {
    uploadAbortRef.current.get(uploadId)?.abort();
  }, []);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await sendFile(file);
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  /**
   * COLLAGE DIRECT DE CAPTURE D'ÉCRAN (CLIPBOARD SCREENSHOT)
   */
  const handleCancelPastedImage = useCallback(() => {
    setPastedImage(prev => {
      if (prev?.previewUrl) {
        URL.revokeObjectURL(prev.previewUrl);
      }
      return null;
    });
  }, []);

  const handleConfirmPastedImage = useCallback(async () => {
    if (!pastedImage || isSubmittingPasteRef.current) return;
    isSubmittingPasteRef.current = true;
    const { file, previewUrl } = pastedImage;
    URL.revokeObjectURL(previewUrl);
    setPastedImage(null);
    try {
      await sendFile(file);
    } finally {
      isSubmittingPasteRef.current = false;
    }
  }, [pastedImage, sendFile]);

  // Raccourcis clavier pour la modale de confirmation (Entrée = Valider, Échap = Annuler)
  useEffect(() => {
    if (!pastedImage) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCancelPastedImage();
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleConfirmPastedImage();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [pastedImage, handleCancelPastedImage, handleConfirmPastedImage]);

  // Nettoyage de l'URL blob si changement de conversation ou démontage
  useEffect(() => {
    return () => {
      if (pastedImage?.previewUrl) {
        URL.revokeObjectURL(pastedImage.previewUrl);
      }
    };
  }, [pastedImage]);

  useEffect(() => {
    if (pastedImage) {
      if (pastedImage.previewUrl) URL.revokeObjectURL(pastedImage.previewUrl);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- l'image collée est abandonnée au changement de conversation
      setPastedImage(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- seulement au changement de conversation, pas quand une image est collée
  }, [activeChatId]);

  // Gestionnaire de détection de collage (presse-papiers image vs texte)
  const handlePaste = useCallback((e: React.ClipboardEvent | ClipboardEvent) => {
    if (e.defaultPrevented) return;
    if (!activeChatId || activeChatId === SYSTEM_BOT_ID) return;

    // Si une autre modale est ouverte, ne pas intercepter
    if (
      showAddContactModal ||
      showSceneModal ||
      showAvatarModal ||
      showPasswordModal ||
      showResetE2EModal ||
      showBgModal ||
      showWinksModal ||
      showAllEmoticonsModal ||
      showCustomEmoticonsModal ||
      showFontModal ||
      showOptionsModal
    ) {
      return;
    }

    // Si l'utilisateur colle dans un autre champ texte que le chat (ex: recherche, email...)
    const activeEl = document.activeElement as HTMLElement | null;
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') &&
      !activeEl.classList.contains('chat-textarea')
    ) {
      return;
    }

    const items = e.clipboardData?.items;
    if (!items || items.length === 0) return;

    let imageItem: DataTransferItem | null = null;
    for (let i = 0; i < items.length; i++) {
      if (items[i].kind === 'file' && items[i].type.startsWith('image/')) {
        imageItem = items[i];
        break; // V1 : limiter à la première image trouvée
      }
    }

    // Si aucun élément image : NE PAS appeler preventDefault -> laisser le collage texte natif fonctionner
    if (!imageItem) return;

    e.preventDefault();
    const blob = imageItem.getAsFile();
    if (!blob) return;

    const ext = getExtensionForMime(blob.type);
    const now = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    const timestampStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

    const rawName = blob.name || '';
    const isGenericName = !rawName || rawName === 'image.png' || rawName === 'blob' || rawName === 'screenshot.png';
    const fileName = isGenericName ? `capture_${timestampStr}.${ext}` : rawName;

    const file = new File([blob], fileName, { type: blob.type || 'image/png' });

    // Nettoyer l'ancienne preview éventuelle
    setPastedImage(prev => {
      if (prev?.previewUrl) {
        URL.revokeObjectURL(prev.previewUrl);
      }
      return null;
    });

    const previewUrl = URL.createObjectURL(file);
    setPastedImage({ file, previewUrl });
  }, [
    activeChatId,
    showAddContactModal,
    showSceneModal,
    showAvatarModal,
    showPasswordModal,
    showResetE2EModal,
    showBgModal,
    showWinksModal,
    showAllEmoticonsModal,
    showCustomEmoticonsModal,
    showFontModal,
    showOptionsModal
  ]);

  // Écouter le collage au niveau global pour la fenêtre de discussion active
  useEffect(() => {
    if (!activeChatId) return;
    const onWindowPaste = (e: ClipboardEvent) => {
      handlePaste(e);
    };
    window.addEventListener('paste', onWindowPaste);
    return () => {
      window.removeEventListener('paste', onWindowPaste);
    };
  }, [activeChatId, handlePaste]);

  /**
   * GESTION DES CLIPS VOCAUX
   */
  const handleCancelVoiceClip = () => {
    cancelRecordingRef.current = true;
    if (mediaRecorder) {
      if (mediaRecorder.stream) {
        mediaRecorder.stream.getTracks().forEach(t => t.stop());
      }
      mediaRecorder.stop();
      setIsRecording(false);
      setMediaRecorder(null);
    }
  };

  const handleVoiceClip = async () => {
    if (activeChatId === SYSTEM_BOT_ID) {
      notify(t.notices.botNoVoice);
      return;
    }
    if (!isRecording) {
      cancelRecordingRef.current = false;
      try {
        if (!navigator.mediaDevices || !window.isSecureContext) {
          notify(t.notices.micInsecure, { icon: '⚠️' });
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        // 32 kbit/s : largement suffisant pour la voix (Opus), et garde un clip de
        // VOICE_CLIP_MAX_MS sous la limite de 1 Mo des trames socket (double base64 inclus).
        let recorder: MediaRecorder;
        try {
          recorder = new MediaRecorder(stream, { audioBitsPerSecond: VOICE_CLIP_BITRATE });
        } catch {
          recorder = new MediaRecorder(stream);
        }
        const chunks: Blob[] = [];
        
        recorder.ondataavailable = (e) => chunks.push(e.data);
        
        recorder.onstop = async () => {
          stream.getTracks().forEach(t => t.stop());
          if (cancelRecordingRef.current) return;
          const blob = new Blob(chunks, { type: recorder.mimeType });
          const reader = new FileReader();
          reader.readAsDataURL(blob);
          reader.onloadend = async () => {
            let base64Audio = reader.result as string;
             base64Audio = base64Audio.replace(/; *codecs=[^;]+/, '');
            
            if (!myKeys) return;
            const contactPubKey = await getPublicKey(activeChatId);
            if (!contactPubKey) {
              notify(t.notices.contactNeverConnected, { icon: '⚠️' });
              return;
            }

            const unencryptedPayload = {
              text: '--- Clip vocal ---',
              sender: myNickname,
              style: { ...fontSettings },
              audio: base64Audio,
              type: 'audio'
            };

            try {
              const e2eData = await sealForContact(unencryptedPayload, activeChatId, contactPubKey);
              const msgData = {
                senderId: user?.id,
                receiverId: activeChatId,
                text: JSON.stringify(e2eData),
                style: null,
                audio: null,
                type: 'audio',
                isPrivate: !!effectivePrivateModes[activeChatId]
              };

              const clientMsgId = 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
              const nowIso = new Date().toISOString();
              const formattedTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

              const myLocalMsg: Message = {
                ...unencryptedPayload,
                id: clientMsgId,
                clientMsgId,
                senderId: user?.id,
                sender_id: user?.id,
                receiverId: activeChatId,
                receiver_id: activeChatId,
                sender: myNickname || user?.nickname || 'Moi',
                time: formattedTime,
                timestamp: nowIso,
                _isPending: true
              };

              setMessages(prev => ({
                ...prev,
                [activeChatId]: [...(prev[activeChatId] || []), myLocalMsg]
              }));

              // Sans socket, deliverSealedMessage marque le message « Non envoyé » (renvoyable)
              deliverSealedMessage(activeChatId, clientMsgId, msgData, myLocalMsg, unencryptedPayload, 'audio');
            } catch (err) {
              console.error("Échec chiffrement clip vocal:", err);
            }
          };
        };
        
        recorder.start();
        setMediaRecorder(recorder);
        setIsRecording(true);

        // Arrêt automatique à la durée maximale : le clip est envoyé normalement.
        const recordingChatId = activeChatId;
        const autoStopTimer = setTimeout(() => {
          if (recorder.state !== 'recording') return;
          stream.getTracks().forEach(tr => tr.stop());
          recorder.stop();
          setIsRecording(false);
          setMediaRecorder(null);
          setMessages(prev => ({
            ...prev,
            [recordingChatId]: [...(prev[recordingChatId] || []), systemLine(t.chat.voiceClipMaxReached, { timestamp: new Date().toISOString() })]
          }));
        }, VOICE_CLIP_MAX_MS);
        recorder.addEventListener('stop', () => clearTimeout(autoStopTimer));
      } catch { 
        notify(t.notices.micUnavailable, { icon: '⚠️' });
      }
    } else {
      if (mediaRecorder?.stream) {
        mediaRecorder.stream.getTracks().forEach(t => t.stop());
      }
      mediaRecorder?.stop();
      setIsRecording(false);
      setMediaRecorder(null);
    }
  };

  /**
   * RÉINITIALISATION DES CLÉS E2E (OUVERTURE DE LA MODALE DE CONFIRMATION)
   */
  // Mode privé global (menu principal et Options → Sécurité)
  const toggleGlobalPrivateMode = () => {
    const newGlobal = !globalPrivateMode;
    setGlobalPrivateMode(newGlobal);
    // Persisté côté serveur, qui diffuse le nouvel état aux contacts (user_status_changed)
    axios.post('/api/user/global-private', { userId: user?.id, globalPrivate: newGlobal }).catch(console.error);
  };

  const handleResetE2EKeys = () => {
    setShowStatusMenu(false);
    setResetE2EPassword('');
    setResetE2EError(null);
    setShowResetE2EModal(true);
  };

  /**
   * CONFIRMATION ET EXÉCUTION DU RESET E2E (ZERO-KNOWLEDGE DE BOUT EN BOUT)
   */
  const handleConfirmResetE2EKeys = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!user || !resetE2EPassword) return;

    setIsResettingE2E(true);
    setResetE2EError(null);

    try {
      // 1. Dérivation Zero-Knowledge locale depuis le mot de passe utilisateur
      const { authKeyHex, legacyAuthKeyHex, vaultKey } = await deriveZeroKnowledgeKeys(user.username, resetE2EPassword);

      // 2. Génération d'une nouvelle paire de clés cryptographiques RSA 2048 bits
      const newKeyPair = await generateKeyPair();
      const pubJwk = newKeyPair.publicKeyJwk;
      const privJwk = newKeyPair.privateKeyJwk;

      // 3. Chiffrement de la nouvelle clé privée avec la vaultKey dérivée
      const newVault = await encryptPrivateKeyVault(privJwk, vaultKey);

      // 4. Appel sécurisé de l'API avec JWT
      let res;
      try {
        res = await axios.post('/api/user/reset-e2e-keys', { authKeyHex, publicKey: pubJwk, encryptedPrivateKey: newVault });
      } catch (firstErr) {
        // Compte pas encore migré vers la clé liée au serveur (connecté par un appareil mémorisé)
        if ((firstErr as { response?: { status?: number } }).response?.status !== 401) throw firstErr;
        res = await axios.post('/api/user/reset-e2e-keys', { authKeyHex: legacyAuthKeyHex, publicKey: pubJwk, encryptedPrivateKey: newVault });
      }

      if (res.data && res.data.success) {
        // 5. Purge complète des données locales chiffrées (messages, clés privées, contacts vérifiés)
        const purgeErrors: string[] = [];
        try {
          // Seulement la copie de CE compte : celles des autres comptes du navigateur sont
          // chiffrées avec leurs propres clés, que cette réinitialisation ne touche pas
          await LocalDB.clearUser(user.id);
        } catch (err) {
          console.error('[Reset] Échec purge LocalDB:', err);
          purgeErrors.push(t.notices.purgeItemMessages);
        }
        try {
          // Seulement les clés mémorisées de CE compte : les autres comptes du navigateur
          // gardent les leurs (elles ne sont pas concernées par cette réinitialisation)
          const resKeys = await E2EEKeyStorage.removeKeys(user.id);
          if (!resKeys) {
            console.error('[Reset] Échec purge E2EEKeyStorage');
            purgeErrors.push(t.notices.purgeItemKeys);
          }
        } catch (err) {
          console.error('[Reset] Exception purge E2EEKeyStorage:', err);
          purgeErrors.push(t.notices.purgeItemKeys);
        }
        try {
          const resVC = await VerifiedContactsStorage.clearAll();
          if (!resVC || !resVC.success) {
            console.error('[Reset] Échec purge VerifiedContactsStorage:', resVC?.error);
            purgeErrors.push(t.notices.purgeItemVerified);
          }
        } catch (err) {
          console.error('[Reset] Exception purge VerifiedContactsStorage:', err);
          purgeErrors.push(t.notices.purgeItemVerified);
        }
        try {
          await CustomEmoticonsDB.clearAll();
        } catch (err) {
          console.warn('[Reset] Échec purge CustomEmoticonsDB:', err);
        }

        if (purgeErrors.length > 0) {
          console.error('[Reset] Échec partiel de purge locale:', purgeErrors);
          notify(t.notices.resetPurgePartial.replace('{items}', purgeErrors.join(', ')), { icon: '⚠️' });
        }

        // 6. Nettoyage de l'état en mémoire
        setMessages({});
        setMyKeys(null);
        setVerifiedContacts({});
        setShowResetE2EModal(false);

        // 7. Déconnexion propre et redirection vers l'écran d'accueil/authentification
        handleLogout('Réinitialisation E2E effectuée avec succès');
      } else {
        setResetE2EError(serverErrorFromResponse(undefined, res.data, t, language, t.notices.resetFailed));
      }
    } catch (err) {
      console.error("[Reset E2E] Erreur:", err);
      const errorMsg = serverErrorText(err, t, language, t.notices.resetError);
      setResetE2EError(errorMsg);
    } finally {
      setIsResettingE2E(false);
    }
  };

  /**
   * DÉCONNEXION (PURGE COMPLÈTE DE LA MÉMOIRE VIVE)
   */
  // `local` : session déjà révoquée par le serveur — on nettoie seulement cet appareil
  // (appeler /api/logout révoquerait aussi la session de l'appareil à l'origine de la demande).
  const handleLogout = async (reason?: string, opts: { local?: boolean } = {}) => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    if (reason) console.warn("[Session] Déconnexion:", reason); 
    if (!opts.local) {
      if (socket) {
        socket.emit('manual_disconnect');
      }
      // SÉCURITÉ : révocation côté serveur d'abord (toutes les sessions du compte, et ses
      // abonnements Push / jetons FCM) et suppression du cookie HttpOnly. Si elle échoue
      // (erreur serveur, hors ligne, délai dépassé), on ne fait pas comme si elle avait réussi :
      // le cookie resterait valide et les autres sessions ouvertes.
      const revocation = await revokeSessionOnServer(user?.token);
      if (revocation === 'failed') {
        // La session est toujours ouverte : manual_disconnect a déjà fermé la connexion temps
        // réel, on la rétablit tout de suite (présence et messages), que l'on réessaie ou non
        if (socket && !socket.connected) socket.connect();
        loggingOutRef.current = false;
        const retry = await askConfirm(t.auth.logoutFailed, { title: t.auth.logout, icon: '⚠️', confirmLabel: t.auth.logoutRetry });
        if (retry) await handleLogout(reason, opts);
        return;
      }
      // 'revoked' : révoquée maintenant ; 'ended' : elle n'existait déjà plus (expirée, ou
      // révoquée depuis un autre appareil) — dans les deux cas, la purge locale va à son terme
    } else {
      socket?.disconnect();
    }
    try {
      // Puis désabonnement de cet appareil de son côté (navigateur ; app : jeton FCM supprimé
      // chez Firebase), borné dans le temps : jamais bloquant pour la purge qui suit
      await withTimeout(Promise.allSettled([unsubscribeFromWebPush(), resetNativePushToken()]).then(() => undefined), 5000, undefined);
    } finally {
      await purgeLocalSession(reason);
    }
  };
  /**
   * POST /api/logout, borné à 10 s. 'revoked' : le serveur a révoqué les sessions ; 'ended' :
   * la session n'existait déjà plus (401 / 403 de l'authentification) ; 'failed' : erreur du
   * serveur, réseau ou délai dépassé (la session est peut-être toujours ouverte).
   */
  const revokeSessionOnServer = async (token?: string): Promise<'revoked' | 'ended' | 'failed'> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch('/api/logout', {
        method: 'POST',
        headers: token ? { 'Authorization': `Bearer ${token}` } : {},
        credentials: 'include',
        signal: controller.signal
      });
      if (res.ok) return 'revoked';
      if (res.status === 401 || res.status === 403) return 'ended';
      console.warn('[Logout] Révocation refusée par le serveur :', res.status);
      return 'failed';
    } catch (e) {
      console.warn('[Logout] Erreur appel /api/logout:', e);
      return 'failed';
    } finally {
      clearTimeout(timer);
    }
  };
  // SÉCURITÉ : purge de tout ce que la session a laissé sur l'appareil, quoi qu'il arrive avant
  const purgeLocalSession = async (reason?: string) => {
    draftsRef.current = {};
    // SÉCURITÉ : Purge complète du stockage JS
    try {
      localStorage.removeItem('token');
      localStorage.removeItem('wlm_user'); 
      localStorage.removeItem('wlm_open_chats');
      localStorage.removeItem('wlm_active_chat');
      sessionStorage.clear();
      // Message affiché sur l'écran de connexion après le rechargement
      if (reason === 'session_revoked') sessionStorage.setItem('wlm_session_notice', 'revoked');
      if (reason === 'session_expired') sessionStorage.setItem('wlm_session_notice', 'expired');
    } catch {}

    // SÉCURITÉ : Purger les clés E2EE mémorisées sur cet appareil
    try { 
      if (user?.id) {
        await E2EEKeyStorage.removeKeys(user.id);
      }
    } catch (e) { 
      console.warn('[Logout] Erreur purge E2EEKeyStorage:', e); 
    }
    // SÉCURITÉ : Purger le cache IndexedDB des émoticônes personnalisées (clés + assets déchiffrés)
    try { await CustomEmoticonsDB.clearAll(); } catch (e) { console.warn('[Logout] Erreur purge CustomEmoticonsDB:', e); }
    setMyKeys(null);
    setUser(null);
    window.location.reload(); 
  };
  // eslint-disable-next-line react-hooks/immutability -- ref mise à jour après chaque rendu pour les gestionnaires socket
  useEffect(() => { handleLogoutRef.current = handleLogout; });

  // Après une révocation de sessions (token_version incrémenté), seul le cookie renouvelé est
  // valide : un éventuel jeton gardé en mémoire (aujourd'hui le serveur n'en expose pas au JS)
  // serait périmé et ferait révoquer CET appareil au premier appel
  const dropInMemoryToken = () => {
    delete axios.defaults.headers.common['Authorization'];
    setUser(prev => (prev && prev.token ? { ...prev, token: undefined } : prev));
  };

  /**
   * Après « Déconnecter mes autres sessions » ou un changement de mot de passe, le serveur ne
   * garde que les cibles Push que cet appareil a pu lui donner. Si leur lecture a échoué ou
   * dépassé son délai, celles de cet appareil ont été supprimées avec les autres : on les
   * réenregistre (sans rien demander, seulement si les notifications sont déjà autorisées).
   */
  const resubscribeThisDevice = () => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      subscribeToWebPush().catch(() => { /* Push indisponible */ });
    }
    // App Android : synchronisation du jeton FCM (l'état mémorisé est oublié)
    window.dispatchEvent(new Event(NATIVE_PUSH_RESET_EVENT));
    window.dispatchEvent(new Event(NATIVE_PUSH_SYNC_EVENT));
  };

  // Options → Sécurité : couper les autres appareils, garder celui-ci (connexion et Push)
  const revokeOtherSessions = async (): Promise<{ ok: boolean; disconnected?: number }> => {
    try {
      const sub = await getExistingPushSubscription().catch(() => null);
      const fcmToken = await getNativeFcmToken();
      const res = await axios.post('/api/sessions/revoke-others', { socketId: socket?.id, keepPushEndpoint: sub?.endpoint, keepFcmToken: fcmToken ?? undefined });
      dropInMemoryToken();
      resubscribeThisDevice();
      return { ok: true, disconnected: Number(res.data?.disconnected) || 0 };
    } catch {
      return { ok: false };
    }
  };


  /**
   * ACTIONS ET COMMANDES D'OPENWLM (TESTS LOCAUX SANS RÉSEAU)
   */
  const handleAssistantAction = (action: 'emo' | 'wizz' | 'sons' | 'morpion' | 'puissance4' | 'help') => {
    if (action === 'wizz') {
      handleNudge(false);
      return;
    }

    if (action === 'morpion') {
      handleInviteGame('morpion');
      return;
    }

    if (action === 'puissance4') {
      handleInviteGame('puissance4');
      return;
    }

    const nowIso = new Date().toISOString();
    const formattedTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    let botResponseText = '';
    if (action === 'emo') {
      botResponseText = t.bot.emoticonsHelp;
    } else if (action === 'sons') {
      botResponseText = t.bot.soundsTest;
      try {
        SoundManager.play('ONLINE');
        setTimeout(() => {
          SoundManager.play('NEW_MESSAGE');
        }, 1000);
        setTimeout(() => {
          SoundManager.play('NUDGE');
          setIsNudging(true);
          setTimeout(() => setIsNudging(false), 2000);
        }, 2200);
      } catch (e) {
        console.warn("Erreur lecture son:", e);
      }
    } else if (action === 'help') {
      botResponseText = t.bot.commandsHelp;
    }

    if (botResponseText) {
      setTimeout(() => {
        try { SoundManager.play('NEW_MESSAGE'); } catch {}
        setMessages(prev => ({
          ...prev,
          [SYSTEM_BOT_ID]: [
            ...(prev[SYSTEM_BOT_ID] || []),
            {
              senderId: SYSTEM_BOT_ID,
              receiverId: user?.id,
              sender: 'OpenWLM',
              text: botResponseText,
              time: formattedTime,
              timestamp: nowIso
            }
          ]
        }));
      }, 300);
    }
  };
  useEffect(() => { assistantActionRef.current = handleAssistantAction; });

  /**
   * GESTION DES DISCUSSIONS OUVERTES
   */
  const openChat = async (id: number) => {
    // Client de bureau, mode « une fenêtre par conversation » : ouvrir dans une
    // fenêtre séparée au lieu d'un onglet (le bot reste en onglet : id négatif).
    if (
      !DETACHED_CHAT_ID &&
      IS_DESKTOP &&
      appPrefs.layout.conversationWindows &&
      id !== SYSTEM_BOT_ID &&
      window.openwlmDesktop
    ) {
      window.openwlmDesktop.openConversation(id);
      return;
    }
    if (!openChatIds.includes(id)) {
      setOpenChatIds(prev => [...prev, id]);

    }
    setActiveChatId(id);
    loadChatHistory(id);
  };
  const closeChat = (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    setUnreadCounts(prev => { if (!prev[id]) return prev; const next = { ...prev }; delete next[id]; return next; });
    const newIds = openChatIds.filter(cid => cid !== id);
    setOpenChatIds(newIds);
    delete draftsRef.current[id];
    if (activeChatId === id) {
      draftChatIdRef.current = null; // l'onglet fermé ne garde pas de brouillon
      setActiveChatId(newIds.length > 0 ? newIds[0] : 0);
    }
  };

  // Détacher une conversation dans sa propre fenêtre (client de bureau), façon
  // WLM : on demande au processus principal d'ouvrir la fenêtre, puis on retire
  // l'onglet de la fenêtre courante.
  const detachChat = (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    if (!window.openwlmDesktop?.isDesktop) return;
    window.openwlmDesktop.openConversation(id);
    closeChat(e, id);
  };

  /**
   * GLISSER-DÉPOSER DES ONGLETS DE DISCUSSION (DnD natif HTML5)
   */
  const handleTabDragStart = (e: React.DragEvent<HTMLDivElement>, id: number) => {
    // Si l'utilisateur clique sur le bouton de fermeture ou un sous-élément d'action, ignorer le drag
    const target = e.target as HTMLElement | null;
    if (target && target.closest('.chat-tab-close')) {
      e.preventDefault();
      return;
    }
    setDraggedTabId(id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(id));
  };

  const handleTabDragOver = (e: React.DragEvent<HTMLDivElement>, targetId: number) => {
    e.preventDefault();
    if (draggedTabId === null || draggedTabId === targetId) {
      if (dragOverTabId !== null) setDragOverTabId(null);
      if (dropPosition !== null) setDropPosition(null);
      return;
    }

    e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const mouseX = e.clientX;
    const midX = rect.left + rect.width / 2;
    const pos: 'left' | 'right' = mouseX < midX ? 'left' : 'right';

    if (dragOverTabId !== targetId || dropPosition !== pos) {
      setDragOverTabId(targetId);
      setDropPosition(pos);
    }
  };

  const handleTabDragLeave = (e: React.DragEvent<HTMLDivElement>, id: number) => {
    // Empêcher le clignotement lorsque la souris survole un élément enfant de l'onglet
    const relatedTarget = e.relatedTarget as HTMLElement | null;
    if (relatedTarget && e.currentTarget.contains(relatedTarget)) {
      return;
    }
    if (dragOverTabId === id) {
      setDragOverTabId(null);
      setDropPosition(null);
    }
  };

  const handleTabDrop = (e: React.DragEvent<HTMLDivElement>, targetId: number) => {
    e.preventDefault();
    if (draggedTabId !== null && draggedTabId !== targetId && dropPosition !== null) {
      const updated = reorderChatTabs(openChatIds, draggedTabId, targetId, dropPosition);
      setOpenChatIds(updated);
    }
    setDraggedTabId(null);
    setDragOverTabId(null);
    setDropPosition(null);
  };

  const handleTabDragEnd = () => {
    setDraggedTabId(null);
    setDragOverTabId(null);
    setDropPosition(null);
  };

  /**
   * RENDU DU CONTENU DES MESSAGES (Gestion des émoticônes)
   */
  // Émoticônes (personnalisées puis standard) d'un texte sans mise en forme
  const emoticonizeMessage = useCallback((text: string, keyPrefix: string, senderId?: number): (string | React.ReactNode)[] => {
    let parts: (string | React.ReactNode)[] = [text];
    
    // 1. Émoticônes personnalisées (E2EE) - Triées par longueur décroissante : les miennes, plus
    //    celles de l'expéditeur de CE message (jamais celles d'un autre contact)
    // Options → Messages : émoticônes en images, ou laissées en texte (« :) »)
    const showEmoticonImages = appPrefs.messages.emoticonImages;
    const available = { ...(senderId !== undefined ? receivedEmoticons[senderId] : undefined), ...customEmoticonsMap };
    const customShortcuts = showEmoticonImages ? Object.keys(available).sort((a, b) => b.length - a.length) : [];
    customShortcuts.forEach(shortcut => {
      const emoInfo = available[shortcut];
      if (!emoInfo || !emoInfo.url) return; // Fallback texte brut si l'asset n'est pas encore disponible

      const newParts: (string | React.ReactNode)[] = [];
      parts.forEach(part => {
        if (typeof part === 'string') {
          const split = part.split(shortcut);
          split.forEach((s, i) => {
            if (s !== '') newParts.push(s);
            if (i < split.length - 1) {
              newParts.push(
                <img 
                  key={`${keyPrefix}-custom-${shortcut}-${i}`} 
                  src={emoInfo.url} 
                  className="custom-emoticon" 
                  alt={shortcut} 
                  title={shortcut} 
                />
              );
            }
          });
        } else {
          newParts.push(part);
        }
      });
      parts = newParts;
    });

    // 2. Émoticônes de base (Standard) - Triées par longueur décroissante
    const sortedShortcuts = showEmoticonImages ? Object.keys(EMOTICON_MAP).sort((a, b) => b.length - a.length) : [];
    
    sortedShortcuts.forEach(shortcut => {
      const newParts: (string | React.ReactNode)[] = [];
      parts.forEach(part => {
        if (typeof part === 'string') {
          const split = part.split(shortcut);
          split.forEach((s, i) => {
            if (s !== '') newParts.push(s);
            if (i < split.length - 1) {
              newParts.push(
                <img 
                  key={`${keyPrefix}-std-${shortcut}-${i}`} 
                  src={`/assets/emoticons/${EMOTICON_MAP[shortcut]}`} 
                  className="inline-emoticon" 
                  alt={shortcut} 
                  width={19}
                  height={19}
                  draggable={false}
                />
              );
            }
          });
        } else {
          newParts.push(part);
        }
      });
      parts = newParts;
    });
    return parts;
  }, [customEmoticonsMap, receivedEmoticons, appPrefs.messages.emoticonImages]);

  const renderMessageContent = useCallback((text: string, style: Partial<FontSettings> | null | undefined, senderId?: number) => {
    if (!text) return null;
    // Mise en forme ([c=4], [b]…) rendue segment par segment, ou retirée si l'option est désactivée
    let parts: React.ReactNode;
    if (hasPlusFormatting(text)) {
      parts = appPrefs.messages.showFormatting
        ? renderPlusText(text, (plain, key) => emoticonizeMessage(plain, key, senderId), 'msg')
        : emoticonizeMessage(stripPlusTags(text), 'msg', senderId);
    } else {
      parts = emoticonizeMessage(text, 'msg', senderId);
    }

    const s: Partial<FontSettings> = style || { family: 'Segoe UI', weight: 'normal', style: 'normal', color: '#333', size: '10' };
    
    return (
      <div 
        className="msg-content" 
        style={{ 
          fontFamily: s.family, 
          fontWeight: s.weight, 
          fontStyle: s.style, 
          color: s.color, 
          fontSize: `${s.size}pt`, 
          textDecoration: `${s.underline ? 'underline' : ''} ${s.strikeout ? 'line-through' : ''}`.trim(), 
          whiteSpace: 'pre-wrap' 
        }}
      >
        {parts}
      </div>
    );
  }, [emoticonizeMessage, appPrefs.messages.showFormatting]);

  /**
   * CHAMP DE SAISIE RICHE (contentEditable)
   *
   * Le texte reste la source de vérité ; à chaque frappe les raccourcis
   * complétés sont convertis en <img> inline (comme dans les messages). L'image
   * occupe sa largeur réelle et pousse le texte, avec le même `vertical-align`
   * que les bulles. On reconstruit `inputText` (sérialisation) et on restaure le
   * curseur en "unités texte" (une image compte pour la longueur du raccourci).
   */
  const emoticonShortcuts = useMemo<EmoticonShortcut[]>(() => {
    const list: EmoticonShortcut[] = [];
    Object.keys(customEmoticonsMap).forEach((shortcut) => {
      const info = customEmoticonsMap[shortcut];
      if (info?.url) list.push({ shortcut, src: info.url, custom: true });
    });
    Object.keys(EMOTICON_MAP).forEach((shortcut) => {
      list.push({ shortcut, src: `/assets/emoticons/${EMOTICON_MAP[shortcut]}`, custom: false });
    });
    return list.sort((a, b) => b.shortcut.length - a.shortcut.length);
  }, [customEmoticonsMap]);

  /** Remplace le contenu du champ de saisie (rappel, complétion de commande) et place le curseur à la fin. */
  const setRichInput = (text: string) => {
    const root = chatInputRef.current;
    if (!root) return;
    root.replaceChildren();
    if (text) renderRichTokens(root, buildRichTokens(text, emoticonShortcuts));
    setInputText(text);
    root.focus();
    setRichCaretOffset(root, text.length);
  };

  const syncRichInput = (force = false) => {
    const root = chatInputRef.current;
    if (!root) return;
    // Champ vidé (Ctrl+A puis Suppr…) : le navigateur y laisse un <br> de remplissage (parfois
    // dans un <div>), qui deviendrait un saut de ligne invisible en tête de message (et
    // masquerait une commande « / »). Nos propres sauts de ligne sont des nœuds texte, jamais
    // des <br> : un <br> sans aucun autre contenu signifie donc « champ vide ».
    if (root.querySelector('br') && !root.querySelector('img') && /^[\n\u200B]*$/.test(root.textContent || '')) {
      root.replaceChildren();
    }
    const text = serializeRich(root);
    const tokens = buildRichTokens(text, emoticonShortcuts);
    const shortcutCount = tokens.reduce((n, t) => n + (hasShortcutKey(t) ? 1 : 0), 0);
    const domImgCount = root.querySelectorAll('img').length;
    const hasForeign = Array.from(root.childNodes).some(n => n.nodeType !== Node.TEXT_NODE && n.nodeName !== 'IMG');
    // On ne reconstruit QUE si un raccourci vient d'être complété (ou supprimé)
    // ou en cas de nœuds parasites : la frappe normale garde ainsi l'undo et
    // l'IME natifs, et le curseur n'est pas retouché inutilement.
    if (force || hasForeign || shortcutCount !== domImgCount) {
      const caret = getRichCaretOffset(root);
      renderRichTokens(root, tokens);
      setRichCaretOffset(root, caret);
    }
    setInputText(text);
  };
  // Table des émoticônes chargée APRÈS la saisie (émoticône personnelle tout juste créée,
  // émoticône d'un contact arrivée) : le texte déjà tapé est reconverti, sinon « (chat) »
  // restait du texte et le message partait sans l'émoticône
  const syncRichInputRef = useRef(syncRichInput);
  useEffect(() => { syncRichInputRef.current = syncRichInput; });
  useEffect(() => { syncRichInputRef.current(); }, [emoticonShortcuts]);


  // Insère du texte au niveau du curseur (sélecteur d'émoticônes, etc.). Ouvrir le menu fait
  // perdre au champ son focus ; sur Android, sa sélection aussi (et son contenu peut être
  // reconstruit à la fermeture du clavier). Reprendre le focus plaçait alors le curseur au
  // DÉBUT du champ : on restaure la dernière position connue (cf. lastChatCaretRef).
  const insertChatText = (text: string) => {
    const root = chatInputRef.current;
    if (!root) return;
    const sel = window.getSelection();
    const liveSelection = document.activeElement === root && !!sel && sel.rangeCount > 0 && root.contains(sel.anchorNode);
    root.focus();
    if (!liveSelection) {
      const saved = lastChatCaretRef.current;
      setRichCaretOffset(root, saved && saved.chatId === activeChatIdRef.current ? saved.offset : Number.MAX_SAFE_INTEGER);
    }
    let range: Range;
    if (sel && sel.rangeCount > 0 && root.contains(sel.anchorNode)) {
      range = sel.getRangeAt(0);
    } else {
      range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false);
    }
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    if (sel) { sel.removeAllRanges(); sel.addRange(range); }
    syncRichInput();
  };

  // Dernière position du curseur dans le champ de saisie (en caractères, ce qui résiste à une
  // reconstruction du contenu), et la conversation concernée
  const lastChatCaretRef = useRef<{ chatId: number; offset: number } | null>(null);
  useEffect(() => {
    const onSelectionChange = () => {
      const root = chatInputRef.current;
      const sel = window.getSelection();
      if (!root || !sel || sel.rangeCount === 0 || !root.contains(sel.anchorNode)) return;
      lastChatCaretRef.current = { chatId: activeChatIdRef.current, offset: getRichCaretOffset(root) };
    };
    // selectionchange est asynchrone et regroupé : on enregistre aussi à chaque frappe
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('input', onSelectionChange, true);
    document.addEventListener('keyup', onSelectionChange, true);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('input', onSelectionChange, true);
      document.removeEventListener('keyup', onSelectionChange, true);
    };
  }, []);

  // 🎨 : entoure la sélection du champ de saisie (ou insère au curseur) avec des balises
  const wrapChatSelection = (open: string, close: string) => {
    const root = chatInputRef.current;
    if (!root) return;
    const sel = window.getSelection();
    const selected = sel && sel.rangeCount > 0 && root.contains(sel.anchorNode) ? sel.toString() : '';
    insertChatText(open + selected + close);
    // Sans sélection : curseur entre les balises, prêt pour la saisie
    if (!selected) setRichCaretOffset(root, getRichCaretOffset(root) - close.length);
  };

  const handleRichKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Rappel des messages envoyés
    if ((e.ctrlKey || e.metaKey) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      sentHistory.recall(e.key === 'ArrowUp' ? -1 : 1, inputText, setRichInput);
      return;
    }
    // Complétion de la commande « / » en cours
    if (e.key === 'Tab' && commandHelper && commandHelper.length > 0) {
      e.preventDefault();
      setRichInput(`/${commandHelper[0].name} `);
      return;
    }
    if (e.key !== 'Enter') return;
    // Validation d'un candidat (clavier japonais, chinois, coréen, complétion Android) : pas un envoi
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    if (e.shiftKey) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const node = document.createTextNode('\n');
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      syncRichInput(true);
    } else {
      handleSendMessage();
    }
  };

  const handleRichPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    const hasImage = items ? Array.from(items).some(it => it.kind === 'file' && it.type.startsWith('image/')) : false;
    if (hasImage) return; // laissé au listener global (aperçu de pièce jointe)
    e.preventDefault();
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (text) document.execCommand('insertText', false, text);
    syncRichInput();
  };

  // Vide le champ lorsque son contenu a été consommé (envoi) ailleurs
  useEffect(() => {
    inputTextRef.current = inputText;
    const root = chatInputRef.current;
    if (root && inputText === '' && serializeRich(root) !== '') {
      root.replaceChildren();
    }
  }, [inputText]);

  // Changement d'onglet : on range le brouillon de la conversation quittée et on
  // restaure celui de la conversation affichée (sinon le texte suivait partout).
  useLayoutEffect(() => {
    const prevId = draftChatIdRef.current;
    if (prevId === activeChatId) return;
    if (prevId !== null) {
      const text = inputTextRef.current;
      if (text) draftsRef.current[prevId] = text;
      else delete draftsRef.current[prevId];
    }
    draftChatIdRef.current = activeChatId;
    const draft = draftsRef.current[activeChatId] || '';
    inputTextRef.current = draft;
    setInputText(draft);
    const root = chatInputRef.current;
    if (root) {
      root.replaceChildren();
      if (draft) renderRichTokens(root, buildRichTokens(draft, emoticonShortcuts));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChatId]);

  /**
   * RENDU DU COMPOSANT
   */

  // Nouvelle version de l'interface disponible sur le serveur (aussi sur l'écran de connexion)
  const updateBanner = appUpdate.updateAvailable ? (
    <div className="wlm-toast-persistence wlm-update-banner" role="status" aria-live="polite">
      <div className="wlm-toast-content">
        <span className="wlm-toast-icon">⟳</span>
        <span className="wlm-toast-text">{t.notices.updateAvailable}</span>
      </div>
      <button type="button" className="wlm-update-reload" onClick={appUpdate.reloadNow}>
        {t.notices.updateReload}
      </button>
      <button
        type="button"
        className="wlm-toast-close"
        onClick={appUpdate.dismissUpdate}
        title={t.common.close}
      >
        ✕
      </button>
    </div>
  ) : null;

  // Écran de chargement élégant pendant la vérification du coffre-fort local E2EE
  if (isAuthInitializing) {
    return (
      <div className="wlm-auth-container">
        <div className="wlm-auth-box" style={{ textAlign: 'center', padding: '40px 20px' }}>
          <img src="/assets/openwlm_logo.png" alt="OpenWLM Logo" className="wlm-auth-logo-img" style={{ width: 64, height: 64, margin: '0 auto 15px', display: 'block' }} />
          <div className="wlm-logo-text-large" style={{ marginBottom: 12 }}>OpenWLM</div>
          <div style={{ fontSize: '12px', color: '#004b8d', fontWeight: 'bold' }}>
            {t.auth.signingIn}
          </div>
        </div>
      </div>
    );
  }

  // Clés scellées par l'appareil : déverrouillage (Hello, empreinte…) avant d'entrer
  if (lockedSession && !user) {
    return (
      <DeviceUnlock
        username={lockedSession.serverUser.nickname || lockedSession.serverUser.username}
        method={lockedSession.protectedKey.method}
        onUnlock={unlockDeviceSession}
        onUsePassword={abandonLockedSession}
      />
    );
  }

  // Redirection vers l'authentification si aucun utilisateur n'est connecté ou si les clés ne sont pas en mémoire
  if (!user || !myKeys) {
    let fallbackUsername = '';
    let fallbackId: number | undefined;
    try {
      const saved = localStorage.getItem('wlm_user');
      if (saved) { const su = JSON.parse(saved); fallbackUsername = su?.username || ''; fallbackId = Number(su?.id) || undefined; }
    } catch {}
    const loginStatus = loadPreferredStatus(user?.id ?? fallbackId) ?? undefined;
    return (
      <>
        <Auth onLogin={handleUserLogin} initialUsername={user?.username || fallbackUsername} initialStatus={loginStatus} />
        {updateBanner}
      </>
    );
  }

  // Détermination du contact actif pour l'affichage de la discussion
  const activeContact = (activeChatId === SYSTEM_BOT_ID ? { ...SYSTEM_BOT_CONTACT, psm: t.bot.status } : contacts.find(c => c.id === activeChatId)) || { 
    id: 0, 
    username: '',
    nickname: 'Contact...', 
    status: 'offline', 
    psm: 'Hors ligne', 
    avatar: '/assets/usertiles/guest.png', 
    scene: '/assets/scenes/0006.png', 
    blocked: 0 
  };

  // Détermination de l'arrière-plan de la discussion courante
  const convBg = activeChatId ? (conversationBackgrounds[activeChatId] || '') : '';

  // Filtrage des contacts pour la liste (En ligne / Hors ligne / Recherche)
  // Options → Disposition : tri (par statut puis nom, ou par nom) et contacts hors ligne.
  // Les contacts BLOQUÉS restent toujours visibles (c'est là qu'on les débloque).
  const contactName = (c: Contact) => (c.nickname || c.username || '').toLowerCase();
  const STATUS_RANK: Record<string, number> = { online: 0, busy: 1, away: 2 };
  const byName = (a: Contact, b: Contact) => contactName(a).localeCompare(contactName(b));
  const sortContacts = (list: Contact[]) => [...list].sort(appPrefs.layout.sortBy === 'name'
    ? byName
    : (a, b) => (STATUS_RANK[a.status || 'online'] ?? 3) - (STATUS_RANK[b.status || 'online'] ?? 3) || byName(a, b));

  const onlineContacts = Array.isArray(contacts) ? sortContacts(contacts.filter(c => 
    Number(c.blocked) === 0 && 
    (c.status || 'online') !== 'offline' && 
    contactName(c).includes(searchQuery.toLowerCase())
  )) : [];

  const offlineContacts = Array.isArray(contacts) ? sortContacts(contacts.filter(c => 
    (Number(c.blocked) === 1 || ((c.status || 'online') === 'offline' && appPrefs.layout.showOffline)) && 
    contactName(c).includes(searchQuery.toLowerCase())
  )) : [];

  return (
    <div
      className={`wlm-desktop ${activeChatId !== 0 ? 'chat-open' : ''} ${isNudging ? 'wlm-nudge' : ''} ${DETACHED_CHAT_ID ? 'detached' : ''}`}
      style={{ '--roster-width': `${appPrefs.layout.rosterWidth}px` } as React.CSSProperties}
    >
      {/* Affichage d'un Wink (Clin d'œil) si actif */}
      {activeWink && <WinkPlayer key={`${activeWink}-${winkCounter}`} winkId={activeWink} onFinish={handleWinkFinish} />}
      
      {/* --- BARRE LATÉRALE (LISTE DE CONTACTS) --- */}
      <div className="wlm-side contact-list-window" onClick={() => setShowStatusMenu(false)}>
        {/* Bord droit : élargir / réduire la liste (ordinateur) */}
        <RosterResizer width={appPrefs.layout.rosterWidth} />
        
        {/* Logo et Branding */}
        <div className="wlm-branding">
          <div className="wlm-logo"></div>
          <div className="wlm-logo-text">Open<span>WLM</span></div>
          {canInstallPWA && !isNativeApp() && (
            <button 
              className="pwa-install-btn" 
              onClick={() => promptPWAInstall()}
              title={t.roster.installPWATooltip}
            >
              📥 {t.roster.installPWA}
            </button>
          )}
        </div>

        {/* En-tête Profil (Avatar, Nom, PSM) */}
        <div className="wlm-header-main">
          <div className="header-scene" style={{ backgroundImage: sceneBackground(myScene) }}></div>
          <div className="folded-corner" onClick={() => setShowSceneModal(true)} title={t.roster.changeSceneTooltip}></div>
          
          <div className="header-content-inner">
            <div className={`wlm-avatar-glass ${myStatus}`} onClick={() => setShowAvatarModal(true)} style={{ cursor: 'pointer', position: 'relative' }}>
              <img src={myAvatar} alt="Avatar" />
              {globalPrivateMode && (
                <div className="padlock-badge" title={t.chat.privateModeActive} style={{ bottom: '-2px', right: '-2px' }}>🔒</div>
              )}
            </div>
            
            <div className="user-info-text">
              <div className="user-name-status">
                {isEditingNickname ? (
                  <input 
                    className="user-name-input" 
                    value={myNickname} 
                    maxLength={300}
                    autoFocus 
                    onChange={e => setMyNickname(e.target.value)} 
                    onFocus={() => { nicknameBeforeEditRef.current = myNickname; }}
                    onBlur={commitNickname} 
                    onKeyDown={e => e.key === 'Enter' && commitNickname()} 
                  />
                ) : (
                  <span className="nickname-display" onClick={() => setIsEditingNickname(true)} title={t.roster.editTooltip}>{formatNickname(myNickname)}</span>
                )}
                
                <span className="status-trigger" onClick={(e) => { e.stopPropagation(); setShowStatusMenu(!showStatusMenu); }}>
                  <span className="status-label">({getStatusLabel(myStatus)}) ▼</span>
                </span>

                {isDeviceRemembered && (
                  <span 
                    className="wlm-e2ee-device-icon" 
                    title={t.auth.deviceRememberedTooltip}
                    aria-label={t.auth.deviceRememberedTooltip}
                  >
                    <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
                      <path d="M8 1a3.5 3.5 0 0 0-3.5 3.5V6H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-.5V4.5A3.5 3.5 0 0 0 8 1zm2 5H6V4.5a2 2 0 1 1 4 0V6z"/>
                    </svg>
                  </span>
                )}

                {/* Menu déroulant de Statut et Options */}
                {showStatusMenu && (
                  <div ref={statusMenuRef} role="menu" className="wlm-status-dropdown" onKeyDown={menuKeyNav}>
                    {STATUS_OPTIONS.map(opt => (
                      <div key={opt.id} className="dropdown-item" role="menuitem" tabIndex={0} onClick={() => { setMyStatus(opt.id); savePreferredStatus(user?.id, opt.id); setShowStatusMenu(false); syncProfile({ status: opt.id }); }}>
                        <div className={`status-icon-box ${opt.id}`}></div>{getStatusLabel(opt.id)}
                      </div>
                    ))}
                    <div className="dropdown-item separator" role="separator"></div>
                    <div className="dropdown-item" role="menuitem" tabIndex={0} onClick={() => { toggleGlobalPrivateMode(); setShowStatusMenu(false); }}>
                      {globalPrivateMode ? t.roster.globalPrivateOn : t.roster.globalPrivateOff}
                    </div>
                    <div className="dropdown-item" role="menuitem" tabIndex={0} onClick={() => { setShowOptionsModal(true); setShowStatusMenu(false); }}>{t.roster.optionsMenu}</div>
                    <div className="dropdown-item" role="menuitem" tabIndex={0} onClick={() => { setShowHelp(true); setShowStatusMenu(false); }}>{t.extras.helpMenu}</div>
                    {/* La langue se choisit dans Options → Personnel */}
                    <div className="dropdown-item" role="menuitem" tabIndex={0} onClick={() => handleLogout()}>{t.auth.logout}</div>
                    <div className="dropdown-item" role="menuitem" tabIndex={0} onClick={() => { setShowStatusMenu(false); setConfirmSignOutOthers(true); }}>{t.roster.signOutOtherDevices}</div>
                    {isDeviceRemembered && (
                      <div 
                        className="dropdown-item" 
                        role="menuitem"
                        tabIndex={0}
                        onClick={() => { handleForgetDevice(); setDeviceLockActive(false); setShowStatusMenu(false); }}
                        style={{ color: '#b33927' }}
                      >
                        🔓 {t.auth.forgetDevice}
                      </div>
                    )}
                    <div className="dropdown-item separator" role="separator"></div>
                    <div className="dropdown-item" role="menuitem" tabIndex={0} onClick={() => { setShowAvatarModal(true); setShowStatusMenu(false); }}>{t.roster.changeAvatar}</div>
                    <div className="dropdown-item" role="menuitem" tabIndex={0} onClick={() => { setShowSceneModal(true); setShowStatusMenu(false); }}>{t.roster.changeScene}</div>
                    <div className="dropdown-item" role="menuitem" tabIndex={0} onClick={() => { setIsEditingNickname(true); setShowStatusMenu(false); }}>{t.roster.changeNickname}</div>
                    <div className="dropdown-item" role="menuitem" tabIndex={0} onClick={() => { setShowPasswordModal(true); setShowStatusMenu(false); }}>{t.roster.changePasswordMenu}</div>
                    <div className="dropdown-item" role="menuitem" tabIndex={0} onClick={handleResetE2EKeys} style={{color:'red'}}>{t.roster.resetE2EKeys}</div>
                  </div>
                )}
              </div>

              {/* Message Personnel (PSM) */}
              {isEditingPSM ? (
                <input 
                  className="user-psm-input" 
                  value={myPSM} 
                  maxLength={600}
                  autoFocus 
                  onChange={e => setMyPSM(e.target.value)} 
                  onFocus={() => { psmBeforeEditRef.current = myPSM; }}
                  onBlur={commitPSM} 
                  onKeyDown={e => e.key === 'Enter' && commitPSM()} 
                />
              ) : (
                <div className="user-psm-display" onClick={() => setIsEditingPSM(true)} title={t.roster.editTooltip}>
                  {formatNickname(myPSM) || t.roster.defaultPsm}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Barre d'actions rapides (Recherche, Ajout contact) */}
        <div className="wlm-actions-bar">
          <div className="search-wrapper">
            <input type="text" placeholder={t.common.search} value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            <i className="search-magnifier">🔍</i>
          </div>
          <div className="actions-icons-right">
            <span onClick={() => setShowAddContactModal(true)} style={{cursor:'pointer'}} title={t.roster.addContact}>👤+</span> 
            <span title={t.roster.organizationTooltip}>▤</span> 
            <span title={t.roster.messagesTooltip}>✉️</span>
          </div>
        </div>

        {/* Liste des Contacts (Roster) */}
        <ContactRoster
          unreadCounts={unreadCounts}
          pendingInvites={pendingInvites}
          onlineContacts={onlineContacts}
          offlineContacts={offlineContacts}
          activeChatId={activeChatId}
          isGroupOpen={isGroupOpen}
          onToggleOnlineGroup={() => setIsGroupOpen(!isGroupOpen)}
          isOfflineGroupOpen={isOfflineGroupOpen}
          onToggleOfflineGroup={() => setIsOfflineGroupOpen(!isOfflineGroupOpen)}
          isServicesGroupOpen={isServicesGroupOpen}
          onToggleServicesGroup={() => setIsServicesGroupOpen(!isServicesGroupOpen)}
          onOpenChat={openChat}
          onAcceptInvite={handleAcceptInvite}
          onDeclineInvite={handleDeclineInvite}
          onContextMenu={handleContextMenu}
        />
      </div>

      {/* --- FENÊTRE DE CONVERSATION --- */}
      <ChatWindow
        activeChatId={activeChatId}
        hasOpenChats={openChatIds.length > 0}
        isNudging={isNudging}
        onStartBotChat={() => openChat(SYSTEM_BOT_ID)}
        tabs={
          <ChatTabsBar
            openChatIds={openChatIds}
            contacts={contacts}
            activeChatId={activeChatId}
            unreadCounts={unreadCounts}
            draggedTabId={draggedTabId}
            dragOverTabId={dragOverTabId}
            dropPosition={dropPosition}
            isGameTab={(id) => activeGame?.opponentId === id || resumableGames.some(g => g.opponentId === id)}
            onSelectTab={setActiveChatId}
            onCloseTab={closeChat}
            onDetachTab={IS_DESKTOP && !DETACHED_CHAT_ID ? detachChat : undefined}
            onMobileBack={() => setActiveChatId(0)}
            onDragStart={handleTabDragStart}
            onDragOver={handleTabDragOver}
            onDragLeave={handleTabDragLeave}
            onDrop={handleTabDrop}
            onDragEnd={handleTabDragEnd}
          />
        }
        toolbar={
          <ChatToolbar
            activeChatId={activeChatId}
            activeContact={activeContact}
            globalPrivateMode={globalPrivateMode}
            isPrivateMode={effectivePrivateModes}
            showGamesMenu={showGamesMenu}
            onToggleGamesMenu={() => setShowGamesMenu(prev => !prev)}
            onOpenFiles={() => fileInputRef.current?.click()}
            onOpenBackground={() => setShowBgModal(true)}
            onStartVideo={() => handleStartCall(false)}
            onStartCall={() => handleStartCall(true)}
            onInviteGame={handleInviteGame}
            onTogglePrivateMode={() => {
              if (globalPrivateMode) {
                notify(t.chat.privateModeGlobalAlert);
              } else {
                togglePrivateMode(activeChatId);
              }
            }}
            onOpenSafetyModal={handleOpenSafetyModal}
          />
        }
      >
            {/* Vue scindée : Chat à gauche, Jeu à droite */}
            <div className="conversation-split-view" onPaste={handlePaste}>
              <div className="conversation-chat-column">
                {/* Zone principale de discussion */}
                <div className="chat-main-area" style={convBg ? { backgroundImage: conversationBackground(convBg), backgroundSize: 'cover' } : {}}>
               
               {/* En-tête de la discussion (Avatar & PSM du contact) */}
               <div className="conv-header-area" style={{ backgroundImage: sceneBackground(activeContact.scene), backgroundSize: 'cover', backgroundPosition: 'center' }}>
                  <div className="conv-header-overlay"></div>
                  <div className="conv-header-content" style={{ display: 'flex', alignItems: 'flex-end', width: '100%' }}>
                     <div className={`conv-avatar-box ${activeContact.status || 'online'}`} style={{ position: 'relative' }}>
                       <img src={activeContact.avatar} alt="Avatar" />
                       {effectivePrivateModes[activeChatId] && (
                         <div className="padlock-badge" title={t.chat.privateModeActive}>🔒</div>
                       )}
                     </div>
                     <div className="conv-info">
                        <div className="conv-name">
                          {formatNickname(activeContact.nickname || activeContact.username)}
                          {activeContact.id === SYSTEM_BOT_ID && <span className="wlm-bot-badge">{t.bot.badge}</span>}
                          {activeContact.id && activeContact.id !== SYSTEM_BOT_ID && (
                            <button
                              type="button"
                              className={`wlm-safety-badge ${verifiedContacts[activeContact.id]?.verified ? 'verified' : 'unverified'}`}
                              title={verifiedContacts[activeContact.id]?.verified ? t.chat.safetyNumberVerifiedBadge : t.chat.safetyNumberUnverifiedBadge}
                              aria-label={verifiedContacts[activeContact.id]?.verified ? t.chat.safetyNumberVerifiedBadge : t.chat.safetyNumberUnverifiedBadge}
                              onClick={() => handleOpenSafetyModal(activeContact.id)}
                            >
                              {verifiedContacts[activeContact.id]?.verified ? (
                                <svg className="wlm-safety-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                                  <path className="shield-base" d="M8 1.5 C10.8 1.5 13.5 2.4 13.5 2.4 C13.5 7.8 11.2 12.1 8 14.5 C4.8 12.1 2.5 7.8 2.5 2.4 C2.5 2.4 5.2 1.5 8 1.5 Z" />
                                  <path className="shield-glyph" d="M5.3 7.9 L7.1 9.8 L10.8 5.7" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                              ) : (
                                <svg className="wlm-safety-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                                  <path className="shield-base" d="M8 1.5 C10.8 1.5 13.5 2.4 13.5 2.4 C13.5 7.8 11.2 12.1 8 14.5 C4.8 12.1 2.5 7.8 2.5 2.4 C2.5 2.4 5.2 1.5 8 1.5 Z" />
                                  <path className="shield-glyph-mark" d="M6.3 5.3 C6.3 4.3 7.1 3.7 8 3.7 C8.9 3.7 9.7 4.3 9.7 5.2 C9.7 6.4 8.2 6.7 8.2 7.8" fill="none" strokeWidth="1.6" strokeLinecap="round" />
                                  <circle className="shield-glyph-dot" cx="8" cy="9.9" r="0.85" />
                                </svg>
                              )}
                            </button>
                          )}
                          <span style={{fontSize:'12px', fontWeight:'normal', marginLeft: '10px'}}>
                            ({(activeContact.status === 'offline' || !activeContact.id) ? t.status.offline : t.status.online})
                          </span>
                        </div>
                        <div className="conv-psm">{formatNickname(activeContact.psm) || ((activeContact.status === 'offline' || !activeContact.id) ? '' : t.status.online)}</div>
                     </div>
                  </div>
               </div>

                {/* Alerte de changement d'empreinte / clé publique de sécurité */}
                {keyAlertContactId === activeChatId && (
                  <div className="wlm-key-alert-banner">
                    <div className="wlm-key-alert-icon">⚠️</div>
                    <div className="wlm-key-alert-content">
                      <div className="wlm-key-alert-title">{t.chat.safetyNumberChangedAlertTitle}</div>
                      <div className="wlm-key-alert-desc">{t.chat.safetyNumberChangedAlertText}</div>
                    </div>
                    <div className="wlm-key-alert-actions">
                      <button
                        type="button"
                        className="btn-dialog wlm-btn-verify"
                        onClick={() => handleOpenSafetyModal(activeChatId)}
                      >
                        {t.chat.safetyNumberAction}
                      </button>
                      <button
                        type="button"
                        className="wlm-btn-alert-close"
                        onClick={() => setKeyAlertContactId(null)}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )}

                {/* Bannière d'invitation à un jeu reçu */}
                {incomingGameInvite && incomingGameInvite.from === activeChatId && (
                  <div className="wlm-game-invite-banner">
                    <div className="wlm-game-invite-info">
                      <span className="wlm-game-invite-icon">
                        {gameIcon(incomingGameInvite.gameType)}
                      </span>
                      <div className="wlm-game-invite-text">
                        <span className="wlm-game-invite-title">
                          {incomingGameInvite.gameType === 'checkers' ? t.games.inviteCheckersTitle
                            : incomingGameInvite.gameType === 'puissance4' ? t.games.invitePuissance4Title
                            : incomingGameInvite.gameType === 'minesweeper' ? t.games.inviteMinesweeperTitle
                            : t.games.inviteMorpionTitle}
                        </span>
                        <span className="wlm-game-invite-sub">{formatNickname(t.games.inviteLivePrompt.replace('{name}', incomingGameInvite.fromName))}</span>
                      </div>
                    </div>
                    <div className="wlm-game-invite-actions">
                      <button className="btn-game-accept" onClick={handleAcceptGameInvite}>{t.roster.accept}</button>
                      <button className="btn-game-decline" onClick={handleDeclineGameInvite}>{t.roster.decline}</button>
                    </div>
                  </div>
                )}

                {/* Bannière d'invitation à un jeu envoyé */}
                {outgoingGameInvite && outgoingGameInvite.target === activeChatId && (
                  <div className="wlm-game-invite-banner">
                    <div className="wlm-game-invite-info">
                      <span className="wlm-game-invite-icon">⏳</span>
                      <div className="wlm-game-invite-text">
                        <span className="wlm-game-invite-title">
                          {outgoingGameInvite.gameType === 'checkers' ? t.games.invitePendingCheckers
                            : outgoingGameInvite.gameType === 'puissance4' ? t.games.invitePendingPuissance4
                            : outgoingGameInvite.gameType === 'minesweeper' ? t.games.invitePendingMinesweeper
                            : t.games.invitePendingMorpion}
                        </span>
                        <span className="wlm-game-invite-sub">{formatNickname(t.games.inviteSentWaiting.replace('{name}', outgoingGameInvite.targetName))}</span>
                      </div>
                    </div>
                    <div className="wlm-game-invite-actions">
                      <button className="btn-game-decline" onClick={handleCancelOutgoingInvite}>{t.common.cancel}</button>
                    </div>
                  </div>
                )}
                {/* Barre de jeu réduite (permet de discuter tout en suivant la partie) */}
                {activeGame && activeGame.opponentId === activeChatId && isGameMinimized && (
                  <div 
                    className={`wlm-game-docked-pill ${gameSummary.isMyTurn ? 'docked-pill-my-turn' : ''}`}
                    onClick={() => setIsGameMinimized(false)}
                    title={t.games.dockedExpand}
                  >
                    <div className="docked-pill-info">
                      <span className="docked-pill-icon">
                        {gameIcon(activeGame.gameType)}
                      </span>
                      <div className="docked-pill-texts">
                        <span className="docked-pill-title">
                          {formatNickname(t.games.dockedTitle.replace('{game}', activeGame.gameType === 'checkers' ? t.games.checkers : activeGame.gameType === 'puissance4' ? t.games.puissance4 : activeGame.gameType === 'minesweeper' ? t.games.minesweeper : t.games.morpion).replace('{name}', activeGame.opponentName))}
                        </span>
                        <span className="docked-pill-score">
                          {t.games.dockedScore.replace('{myScore}', gameSummary.myScore.toString()).replace('{opponentScore}', gameSummary.opponentScore.toString())}
                        </span>
                      </div>
                      <span className={`docked-pill-badge ${gameSummary.isMyTurn ? 'badge-my-turn' : 'badge-wait'}`}>
                        {gameSummary.winner 
                          ? (gameSummary.winner === 'me' ? t.games.dockedWon : gameSummary.winner === 'opponent' ? t.games.dockedLost : t.games.dockedDraw)
                          : (gameSummary.isMyTurn ? t.games.dockedYourTurn : formatNickname(t.games.dockedOpponentTurn.replace('{name}', activeGame.opponentName)))}
                      </span>
                    </div>
                    <div className="docked-pill-actions" onClick={e => e.stopPropagation()}>
                      <button 
                        className="btn-docked-restore" 
                        onClick={() => setIsGameMinimized(false)}
                        title={t.games.dockedExpand}
                      >
                        {t.games.dockedExpand}
                      </button>
                      <button 
                        className="btn-docked-quit" 
                        onClick={handleQuitActiveGame}
                        title={t.games.quitGameTitle}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )}

               {/* Historique des messages + actions rapides de l'assistant */}
               {/* Recherche dans la conversation (Ctrl+F) */}
               {searchChatId === activeChatId && activeChatId !== 0 && (
                 <ConversationSearch contentKey={messages[activeChatId]} onClose={closeSearch} />
               )}
               <ChatMessageLog
                 messages={messages[activeChatId] || []}
                 activeChatId={activeChatId}
                 contacts={contacts}
                 myId={user?.id}
                 selfDisplayName={myNickname || user?.nickname || user?.username || 'Moi'}
                 myPrivateKeyJwk={myKeys?.privateKeyJwk}
                 chatEndRef={chatEndRef}
                 onResend={onResendStable}
                 onAssistantAction={onAssistantActionStable}
                 renderMessageContent={renderMessageContent}
                 onPlayWink={onPlayWinkStable}
                 hasOlder={!!historyHasMore[activeChatId]}
                 onLoadOlder={loadOlderMessages}
               />

               {/* Fichiers en cours d'envoi vers ce contact : progression, débit, temps restant */}
               {fileUploads.some(u => u.chatId === activeChatId) && (
                 <div className="wlm-uploads">
                   {fileUploads.filter(u => u.chatId === activeChatId).map(u => (
                     <TransferProgress
                       key={u.id}
                       label={t.fileTransfer.sending.replace('{name}', u.fileName)}
                       progress={u.progress}
                       busyText={u.phase === 'encrypting' ? t.fileTransfer.encrypting : u.phase === 'finishing' ? t.fileTransfer.finishing : undefined}
                       onCancel={u.phase === 'finishing' ? undefined : () => cancelUpload(u.id)}
                     />
                   ))}
                 </div>
               )}

               {/* Pied de page (Saisie du message) */}
               <div className="chat-footer">
                  <div className="chat-input-bubble">
                     {/* Liste des commandes « / » et textes rapides correspondant à la saisie */}
                     {commandHelper && <CommandHelper items={commandHelper} onPick={name => setRichInput(`/${name} `)} />}
                     {/* Champ riche : rend les émoticônes en image pendant la frappe */}
                     <div
                        ref={chatInputRef}
                        className="chat-input-rich"
                        contentEditable
                        suppressContentEditableWarning
                        spellCheck={false}
                        role="textbox"
                        aria-multiline="true"
                        data-placeholder={t.chat.typeMessagePlaceholder}
                        onInput={() => syncRichInput()}
                        onKeyDown={handleRichKeyDown}
                        onPaste={handleRichPaste}
                        style={{
                          fontFamily: fontSettings.family,
                          fontWeight: fontSettings.weight,
                          fontStyle: fontSettings.style,
                          color: fontSettings.color,
                          fontSize: `${fontSettings.size}pt`,
                          textDecoration: `${fontSettings.underline ? 'underline' : ''} ${fontSettings.strikeout ? 'line-through' : ''}`.trim()
                        }}
                     />
                     
                     {/* Barre d'outils du chat (Émoticônes, Winks, Wizz, Voice) */}
                     <div className="chat-toolbar" style={{ position: 'relative' }}>
                        <div ref={emoticonContainerRef} className="emoticon-menu-container">
                        <span className="tool-icon" title={t.chat.emoticonsTooltip} onClick={() => setShowEmoticonMenu(!showEmoticonMenu)}>
                          <img src="/assets/icons/emoticon_official.svg" style={{width:'32px', cursor:'pointer'}} alt={t.chat.emoticonsTooltip} />
                        </span>
                        
                        {showEmoticonMenu && (
                          <>
                          <div className="emoticon-backdrop" onClick={() => setShowEmoticonMenu(false)} />
                          <div className="emoticon-popup" onClick={e => e.stopPropagation()}>
                            <div className="emoticon-popup-header">
                              <span>{t.chat.emoticonsTooltip}</span>
                              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                <span className="tout-afficher" onClick={() => { setShowCustomEmoticonsModal(true); setShowEmoticonMenu(false); }} title={t.chat.manageEmoticons}>
                                  + {t.chat.myEmoticons}
                                </span>
                                <span className="tout-afficher" onClick={() => { setShowAllEmoticonsModal(true); setShowEmoticonMenu(false); }}>
                                  {t.chat.emoticonsAll}
                                </span>
                              </div>
                            </div>

                            {/* Section: Mes émoticônes (si l'utilisateur en possède) */}
                            {myCustomEmoticons.length > 0 && (
                              <div className="emoticon-section" style={{ maxHeight: '110px', overflowY: 'auto' }}>
                                <div className="emoticon-section-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <span>{t.chat.myEmoticons} ({myCustomEmoticons.length})</span>
                                  <span 
                                    style={{ fontSize: '10px', color: '#004b8d', cursor: 'pointer', textDecoration: 'underline' }}
                                    onClick={() => { setShowCustomEmoticonsModal(true); setShowEmoticonMenu(false); }}
                                  >
                                    {t.chat.manageEmoticons}
                                  </span>
                                </div>
                                <div className="emoticon-grid">
                                  {myCustomEmoticons.slice(0, 15).map((emo) => {
                                    const emoUrl = customEmoticonsMap[emo.shortcut]?.url;
                                    return (
                                      <div 
                                        key={emo.id} 
                                        className="emoticon-item" 
                                        title={emo.shortcut} 
                                        onClick={() => { insertChatText(emo.shortcut); setShowEmoticonMenu(false); }}
                                      >
                                        {emoUrl ? (
                                          <img src={emoUrl} alt={emo.shortcut} className="custom-emoticon" />
                                        ) : (
                                          <span style={{ fontSize: '9px' }}>...</span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            <div className="emoticon-section">
                              <div className="emoticon-section-title">{t.chat.standardEmoticons}</div>
                              <div className="emoticon-grid">
                                {EMOTICONS_LIST.slice(0, 15).map((emo, idx) => (
                                  <div key={idx} className="emoticon-item" title={emo.shortcut} onClick={() => { insertChatText(emo.shortcut); setShowEmoticonMenu(false); }}>
                                    <img src={`/assets/emoticons/${emo.file}`} alt={emo.shortcut} width={19} height={19} draggable={false} />
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                          </>
                        )}
                        </div>

                        <span className="tool-icon" title={t.chat.winksTooltip} onClick={() => setShowWinksModal(true)}>
                          <img src="/assets/icons/wink_official.svg" style={{width:'32px', cursor:'pointer'}} alt={t.chat.winksTooltip} />
                        </span>
                        
                        <span className="tool-icon" title={t.chat.nudgeTooltip} onClick={() => handleNudge(false)}>
                          <img src="/assets/icons/wizz_reconstructed.svg" style={{width:'36px', cursor:'pointer'}} alt={t.chat.nudgeTooltip} />
                        </span>
                        
                        <span className={`tool-icon ${isRecording ? 'recording' : ''}`} title={isRecording ? t.chat.stopAndSend : t.chat.voiceClip} onClick={handleVoiceClip}>
                          <img src="/assets/icons/voice_clip_official.svg" style={{width:'32px', cursor:'pointer'}} alt={t.chat.voiceClip} />
                        </span>
                        
                        {isRecording && (
                          <span className="tool-icon" title={t.chat.cancelRecording} onClick={handleCancelVoiceClip} style={{ color: 'red', fontWeight: 'bold', fontSize: '20px' }}>✕</span>
                        )}

                        <span className="tool-icon" title={t.chat.filesTooltip} onClick={() => fileInputRef.current?.click()} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                          <svg style={{width:'22px', height:'22px', cursor:'pointer'}} viewBox="0 0 24 24" fill="none" stroke="#004b8d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                          </svg>
                        </span>

                        <input 
                          type="file" 
                          ref={fileInputRef} 
                          style={{ display: 'none' }} 
                          onChange={handleFileSelect} 
                        />
                        
                        <span className="tool-icon" title={t.chat.fontTooltip} style={{ fontSize: '14px', fontWeight: 'bold', color: '#004b8d', cursor:'pointer' }} onClick={() => setShowFontModal(true)}>A/B</span>
                        <FormatPicker onWrap={wrapChatSelection} testId="chat-format-picker" align="right" />
                     </div>
                  </div>
               </div>
            </div>
          </div>

          {/* Colonne latérale de jeu (Morpion ou Jeu de dames) */}
          {activeGame && (
            <div 
              className={`conversation-game-column ${isGameMinimized ? 'minimized' : ''}`}
              style={{
                display: (activeGame.opponentId === activeChatId && !isGameMinimized) ? 'flex' : 'none'
              }}
            >
              {activeGame.gameType === 'checkers' ? (
                <CheckersGame
                  socket={socket}
                  opponentId={activeGame.opponentId}
                  opponentName={activeGame.opponentName}
                  opponentAvatar={activeGame.opponentId === SYSTEM_BOT_ID ? SYSTEM_BOT_CONTACT.avatar : contacts.find(c => c.id === activeGame.opponentId)?.avatar || undefined}
                  myId={user?.id || 0}
                  myName={myNickname || user?.nickname || 'Moi'}
                  myAvatar={myAvatar}
                  myColor={(activeGame.myColor === 'white' || activeGame.myColor === 'black') ? activeGame.myColor : (activeGame.mySymbol === 'W' ? 'white' : 'black')}
                  initialIsMyTurn={activeGame.isMyTurn}
                  onClose={handleGameClose}
                  onMinimize={handleGameMinimize}
                  onGameStateChange={handleGameStateChange}
                />
              ) : activeGame.gameType === 'minesweeper' && activeGame.opponentId !== SYSTEM_BOT_ID ? (
                <MinesweeperGame
                  socket={socket}
                  opponentId={activeGame.opponentId}
                  opponentName={activeGame.opponentName}
                  opponentAvatar={contacts.find(c => c.id === activeGame.opponentId)?.avatar || undefined}
                  myId={user?.id || 0}
                  myName={myNickname || user?.nickname || 'Moi'}
                  myAvatar={myAvatar}
                  myColor={activeGame.myColor === 'red' ? 'red' : 'blue'}
                  initialIsMyTurn={activeGame.isMyTurn}
                  onClose={handleGameClose}
                  onMinimize={handleGameMinimize}
                  onGameStateChange={handleGameStateChange}
                />
              ) : activeGame.gameType === 'puissance4' ? (
                <Puissance4Game
                  socket={activeGame.opponentId === SYSTEM_BOT_ID ? null : socket}
                  isBotOpponent={activeGame.opponentId === SYSTEM_BOT_ID}
                  opponentId={activeGame.opponentId}
                  opponentName={activeGame.opponentName}
                  opponentAvatar={activeGame.opponentId === SYSTEM_BOT_ID ? SYSTEM_BOT_CONTACT.avatar : contacts.find(c => c.id === activeGame.opponentId)?.avatar || undefined}
                  myId={user?.id || 0}
                  myName={myNickname || user?.nickname || 'Moi'}
                  myAvatar={myAvatar}
                  myColor={activeGame.myColor === 'yellow' ? 'yellow' : 'red'}
                  initialIsMyTurn={activeGame.isMyTurn}
                  onClose={handleGameClose}
                  onMinimize={handleGameMinimize}
                  onGameStateChange={handleGameStateChange}
                />
              ) : (
                <MorpionGame
                  socket={activeGame.opponentId === SYSTEM_BOT_ID ? null : socket}
                  isBotOpponent={activeGame.opponentId === SYSTEM_BOT_ID}
                  opponentId={activeGame.opponentId}
                  opponentName={activeGame.opponentName}
                  opponentAvatar={activeGame.opponentId === SYSTEM_BOT_ID ? SYSTEM_BOT_CONTACT.avatar : contacts.find(c => c.id === activeGame.opponentId)?.avatar || undefined}
                  myId={user?.id || 0}
                  myName={myNickname || user?.nickname || 'Moi'}
                  myAvatar={myAvatar}
                  initialSymbol={(activeGame.mySymbol as 'X' | 'O') || 'X'}
                  initialIsMyTurn={activeGame.isMyTurn}
                  onClose={handleGameClose}
                  onMinimize={handleGameMinimize}
                  onGameStateChange={handleGameStateChange}
                />
              )}
            </div>
          )}
        </div>
      </ChatWindow>

      {/* --- MODALES --- */}

      {/* Modale: Vérification de l'empreinte de sécurité (Safety Number) */}
      {showSafetyModal && safetyModalContactId && (() => {
        const modalContact = contacts.find(c => c.id === safetyModalContactId) || (activeContact.id === safetyModalContactId ? activeContact : null);
        const contactName = modalContact ? (modalContact.nickname || modalContact.username) : `#${safetyModalContactId}`;
        const myDisplayName = myNickname || user?.nickname || user?.username || 'Moi';
        const isVerified = !!verifiedContacts[safetyModalContactId]?.verified;
        return (
          <div className="modal-bg" onClick={() => setShowSafetyModal(false)}>
            <div ref={safetyModalRef} role="dialog" aria-modal="true" aria-label={t.chat.safetyNumberTitle} className="modal-box wlm-safety-modal" onClick={e => e.stopPropagation()} style={{ width: '510px' }}>
              <div className="win-modal-header">
                <span>🛡️ {t.chat.safetyNumberTitle} — {formatNickname(contactName)}</span>
                <button type="button" className="win-close-btn" onClick={() => setShowSafetyModal(false)}>✕</button>
              </div>
              <div className="modal-content" style={{ padding: '16px' }}>
                <p style={{ margin: '0 0 10px 0', fontSize: '12px', color: 'var(--text-color, #444)', lineHeight: '1.4' }}>
                  {t.chat.safetyNumberDescription}
                </p>

                <div className="wlm-safety-tip-banner">
                  {t.chat.safetyNumberComparisonTip}
                </div>

                {/* Bloc 1 : Mon Safety Number */}
                <div className="wlm-safety-compare-block">
                  <div className="wlm-safety-compare-header">
                    <span className="wlm-safety-compare-title">👤 {t.chat.safetyNumberMyFingerprintLabel} ({formatNickname(myDisplayName)})</span>
                  </div>
                  <div className="wlm-safety-compare-sub">{t.chat.safetyNumberMyFingerprintSub}</div>
                  <div className="wlm-safety-compare-box">
                    {myFingerprint ? formatSafetyNumber(myFingerprint) : '...'}
                  </div>
                </div>

                {/* Bloc 2 : Safety Number du contact */}
                <div className="wlm-safety-compare-block">
                  <div className="wlm-safety-compare-header">
                    <span className="wlm-safety-compare-title">👤 {formatNickname(t.chat.safetyNumberContactFingerprintLabel.replace('{name}', contactName))}</span>
                  </div>
                  <div className="wlm-safety-compare-sub">{t.chat.safetyNumberContactFingerprintSub}</div>
                  <div className="wlm-safety-compare-box">
                    {activeFingerprint ? formatSafetyNumber(activeFingerprint) : '...'}
                  </div>
                </div>

                {/* Ligne d'état & Confirmation de la vérification humaine */}
                <div className="wlm-safety-status-row">
                  <div className="wlm-safety-status-badge">
                    {isVerified ? (
                      <span className="wlm-badge-verified">✓ {t.chat.safetyNumberVerifiedBadge}</span>
                    ) : (
                      <span className="wlm-badge-unverified">⚪ {t.chat.safetyNumberUnverifiedBadge}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`btn-dialog ${isVerified ? 'btn-unverify' : 'btn-verify'}`}
                    disabled={!activeFingerprint}
                    onClick={() => handleToggleContactVerification(safetyModalContactId, activeFingerprint)}
                  >
                    {isVerified ? t.chat.safetyNumberMarkUnverified : t.chat.safetyNumberMarkVerified}
                  </button>
                </div>

                <div className="modal-buttons" style={{ marginTop: '14px', display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn-dialog" onClick={() => setShowSafetyModal(false)}>
                    {t.chat.safetyNumberClose}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modale: Confirmation d'envoi d'une capture d'écran collée */}
      {pastedImage && (
        <div className="modal-bg" onClick={handleCancelPastedImage}>
          <div className="wlm-paste-modal" onClick={e => e.stopPropagation()}>
            <div className="wlm-paste-modal-header">
              <div className="wlm-paste-title-area">
                <span className="wlm-paste-icon">📷</span>
                <span className="wlm-paste-title">{t.modals.pastedImageTitle}</span>
              </div>
              <button 
                type="button" 
                className="win-close-btn" 
                onClick={handleCancelPastedImage} 
                title={`${t.common.close} (Esc)`}
              >
                ✕
              </button>
            </div>

            <div className="wlm-paste-modal-body">
              <div className="wlm-paste-prompt">
                {t.modals.pastedImagePrompt.replace('{name}', (() => {
                  const activeContact = activeChatId === SYSTEM_BOT_ID ? SYSTEM_BOT_CONTACT : contacts.find(c => c.id === activeChatId);
                  return activeContact?.nickname || activeContact?.username || 'contact';
                })())}
              </div>

              <div className="wlm-paste-preview-container">
                <div className="wlm-paste-thumbnail-box">
                  <img 
                    src={pastedImage.previewUrl} 
                    alt="Preview" 
                    className="wlm-paste-thumbnail" 
                  />
                </div>
                <div className="wlm-paste-meta-box">
                  <div className="wlm-paste-filename" title={pastedImage.file.name}>
                    📁 {pastedImage.file.name}
                  </div>
                  <div className="wlm-paste-filesize">
                    {t.modals.sizeLabel} <strong>{formatFileSize(pastedImage.file.size)}</strong>
                  </div>
                  <div className="wlm-paste-type">
                    {t.modals.formatLabel} {pastedImage.file.type || 'image/png'}
                  </div>
                  <div className="wlm-paste-hint">
                    {t.modals.e2eeExpiryHint}
                  </div>
                </div>
              </div>
            </div>

            <div className="wlm-paste-modal-footer">
              <button 
                type="button" 
                className="win-btn win-btn-primary" 
                onClick={handleConfirmPastedImage}
                autoFocus
              >
                {t.chat.send}
              </button>
              <button 
                type="button" 
                className="win-btn" 
                onClick={handleCancelPastedImage}
              >
                {t.common.cancel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale: Toutes les émoticônes */}
      {showAllEmoticonsModal && (
        <AllEmoticonsModal
          customEmoticons={myCustomEmoticons}
          customEmoticonsMap={customEmoticonsMap}
          standardEmoticons={EMOTICONS_LIST}
          onSelect={(shortcut) => { insertChatText(shortcut); setShowAllEmoticonsModal(false); }}
          onManage={() => { setShowCustomEmoticonsModal(true); setShowAllEmoticonsModal(false); }}
          onClose={() => setShowAllEmoticonsModal(false)}
        />
      )}

      {/* Modale: Gestionnaire des émoticônes personnalisées (E2EE) */}
      <CustomEmoticonsModal 
        isOpen={showCustomEmoticonsModal}
        onClose={() => setShowCustomEmoticonsModal(false)}
        userToken={user?.token}
        publicKeyJwk={myKeys?.publicKeyJwk}
        onEmoticonsChange={handleCustomEmoticonsChange}
        onSelectEmoticon={(shortcut) => {
          insertChatText(shortcut);
          setShowCustomEmoticonsModal(false);
        }}
      />

      {/* Modale: Choix du décor (Scène) */}
      {showSceneModal && (
        <SceneModal
          onClose={() => setShowSceneModal(false)}
          onSelect={(file) => {
            setMyScene(`/assets/scenes/${file}`);
            setShowSceneModal(false);
            syncProfile({ scene: `/assets/scenes/${file}` });
          }}
        />
      )}

      {/* Modale: Ajouter un contact */}
      {showAddContactModal && (
        <AddContactModal
          value={contactEmail}
          onChange={setContactEmail}
          onSubmit={handleInvite}
          onClose={() => setShowAddContactModal(false)}
        />
      )}

      {/* Modale: Modifier l'arrière-plan de la discussion */}
      {showBgModal && (
        <BgModal
          onClose={() => setShowBgModal(false)}
          onSelect={(file) => {
            if (activeChatId) {
              setConversationBackgrounds(prev => setConversationBackground(prev, activeChatId, file));
            }
            setShowBgModal(false);
          }}
        />
      )}

      {/* Modale: Choisir une image perso (Avatar) */}
      {showAvatarModal && (
        <AvatarModal
          onClose={() => setShowAvatarModal(false)}
          onSelect={(tile) => {
            setMyAvatar(`/assets/usertiles/${tile}`);
            setShowAvatarModal(false);
            syncProfile({ avatar: `/assets/usertiles/${tile}` });
          }}
        />
      )}

      {/* Modale: Paramètres de la police (Style Windows Classique) */}
      {showFontModal && (
        <FontModal
          settings={fontSettings}
          onChange={setFontSettings}
          onClose={() => setShowFontModal(false)}
        />
      )}

      {/* Modale: Choix d'un Clin d'œil (Wink) */}
      {showWinksModal && (
        <WinksModal
          onClose={() => setShowWinksModal(false)}
          onSelect={(winkId) => handleSendWink(winkId)}
        />
      )}

      {/* Modale: Changement de mot de passe */}
      {showPasswordModal && (
        <PasswordModal
          onClose={() => setShowPasswordModal(false)}
          onSubmit={async (current, next) => {
            const result = await handleChangePassword(current, next, socket?.id);
            if (result.ok) {
              dropInMemoryToken();
              resubscribeThisDevice();
            }
            // Session révoquée entre-temps (autre appareil) : retour à l'écran de connexion
            if (!result.ok && result.error === 'revoked') await handleLogoutRef.current?.('session_revoked', { local: true });
            return result;
          }}
        />
      )}

      {/* Modale: Réinitialisation des clés de chiffrement E2E */}
      {showResetE2EModal && (
        <div className="modal-bg" onClick={() => !isResettingE2E && setShowResetE2EModal(false)}>
          <div ref={resetModalRef} role="dialog" aria-modal="true" aria-label={t.modals.resetE2ETitle} className="modal-box wlm-reset-modal" onClick={e => e.stopPropagation()}>
            <div className="win-modal-header">
              <span>🛡️ {t.modals.resetE2ETitle}</span>
              <button 
                type="button" 
                className="win-close-btn" 
                disabled={isResettingE2E}
                onClick={() => setShowResetE2EModal(false)}
              >
                ✕
              </button>
            </div>
            <div className="modal-content" style={{ padding: '16px' }}>
              <div className="wlm-reset-warning-banner">
                ⚠️ {t.modals.resetE2EWarningIntro}
              </div>

              <ul className="wlm-reset-points-list">
                <li>• {t.modals.resetE2EPoint1}</li>
                <li>• {t.modals.resetE2EPoint2}</li>
                <li>• {t.modals.resetE2EPoint3}</li>
                <li>• {t.modals.resetE2EPoint4}</li>
                <li>• {t.modals.resetE2EPoint5}</li>
                <li>• {t.modals.resetE2EPoint6}</li>
              </ul>

              <form onSubmit={handleConfirmResetE2EKeys}>
                <div className="wlm-reset-password-section">
                  <label htmlFor="reset-e2e-password-input" style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#333', marginBottom: '6px' }}>
                    {t.modals.resetE2EPasswordPrompt}
                  </label>
                  <input
                    id="reset-e2e-password-input"
                    type="password"
                    value={resetE2EPassword}
                    onChange={(e) => { setResetE2EPassword(e.target.value); setResetE2EError(null); }}
                    placeholder={t.modals.resetE2EPasswordPlaceholder}
                    disabled={isResettingE2E}
                    required
                    className="user-name-input"
                    style={{ width: '100%', boxSizing: 'border-box', padding: '6px' }}
                    autoFocus
                  />
                  {resetE2EError && (
                    <div className="wlm-reset-error">
                      ⚠ {resetE2EError}
                    </div>
                  )}
                </div>

                <div className="win-modal-footer" style={{ marginTop: '16px', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                  <button
                    type="button"
                    className="win-btn"
                    disabled={isResettingE2E}
                    onClick={() => setShowResetE2EModal(false)}
                  >
                    {t.common.cancel}
                  </button>
                  <button
                    type="submit"
                    className="win-btn danger"
                    disabled={isResettingE2E || !resetE2EPassword}
                  >
                    {isResettingE2E ? t.modals.resetE2EInProgress : t.modals.resetE2EConfirmBtn}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Interface d'appel Audio/Vidéo */}
      {activeCallId && (
        <VideoCall 
          key={activeCallId}
          socket={socket} 
          activeChatId={activeCallId} 
          myId={user?.id || 0} 
          contactName={contacts.find(c => c.id === activeCallId)?.nickname || 'Contact'} 
          callerName={myNickname || user?.username || 'Utilisateur'}
          isReceivingCall={isReceivingCall} 
          incomingSignal={callSignal} 
          audioOnly={isAudioOnly}
          myKeys={myKeys}
          getContactPublicKey={getPublicKey}
          autoAnswer={isReceivingCall && autoAnswerCallId === activeCallId}
          onEndCall={() => { setAutoAnswerCallId(null); handleEndCall(); }}
        />
      )}

      {/* Modale: Options */}
      {showOptionsModal && (
        <OptionsModal
          myNickname={myNickname}
          setMyNickname={setMyNickname}
          myPSM={myPSM}
          setMyPSM={setMyPSM}
          enableAutoAway={enableAutoAway}
          setEnableAutoAway={setEnableAutoAway}
          awayTimeout={awayTimeout}
          setAwayTimeout={setAwayTimeout}
          systemIdleEnabled={systemIdleEnabled}
          systemIdleRunning={systemIdleRunning}
          systemIdleStartFailed={systemIdleStartFailed}
          systemIdleSupport={systemIdleSupport}
          enableSystemIdle={enableSystemIdle}
          disableSystemIdle={disableSystemIdle}
          enableDesktopToasts={enableDesktopToasts}
          setEnableDesktopToasts={setEnableDesktopToasts}
          systemPermission={systemPermission}
          prepromptDismissed={prepromptDismissed}
          setPrepromptDismissed={setPrepromptDismissed}
          permissionAttempted={permissionAttempted}
          testAlertFeedback={testAlertFeedback}
          pushStatus={pushStatus}
          pushTestFeedback={pushTestFeedback}
          handleRequestPermission={handleRequestPermission}
          handleTestAlert={handleTestAlert}
          handleTestPush={handleTestPush}
          syncProfile={syncProfile}
          userId={user?.id ?? null}
          socket={socket}
          security={{
            contacts,
            onUnblock: (contactId) => handleBlockContact(contactId, false),
            isDeviceRemembered,
            onForgetDevice: () => { handleForgetDevice(); setDeviceLockActive(false); },
            globalPrivateMode,
            onToggleGlobalPrivate: toggleGlobalPrivateMode,
            safetyNumber: myFingerprint ? formatSafetyNumber(myFingerprint) : '',
            onChangePassword: () => { setShowOptionsModal(false); setShowPasswordModal(true); },
            onResetKeys: () => { setShowOptionsModal(false); handleResetE2EKeys(); },
            onRevokeOtherSessions: revokeOtherSessions,
            deviceLock: { method: deviceLockMethod, active: deviceLockActive, wanted: appPrefs.security.deviceLock, onEnable: enableDeviceLock, onDisable: disableDeviceLock, onLockNow: lockDeviceNow, onDropUnavailable: () => updateAppPrefs('security', { deviceLock: false }) }
          }}
          onClose={() => setShowOptionsModal(false)}
        />
      )}

      {showHelp && <HelpModal onClose={() => setShowHelp(false)} />}

      {/* Menu principal → « Se déconnecter des autres appareils » */}
      {confirmSignOutOthers && (
        <AeroConfirmDialog
          title={t.roster.signOutOtherDevices}
          message={t.settings.securityRevokeConfirm}
          icon="🔒"
          confirmLabel={t.settings.securityRevokeConfirmBtn}
          cancelLabel={t.common.cancel}
          onConfirm={async () => {
            setConfirmSignOutOthers(false);
            const r = await revokeOtherSessions();
            setPersistenceNotice(r.ok ? t.settings.securityRevokeDone : t.settings.securityRevokeError);
          }}
          onCancel={() => setConfirmSignOutOthers(false)}
        />
      )}

      {/* Menu Contextuel (Clic droit sur un contact) */}
      {clearConfirmContactId !== null && (
        <AeroConfirmDialog
          title={t.roster.contextClearHistory}
          message={t.roster.clearHistoryWarning}
          checkboxLabel={t.roster.clearHistoryConfirmCheckbox}
          confirmLabel={t.roster.clearHistoryConfirmBtn}
          cancelLabel={t.common.cancel}
          danger
          onConfirm={() => { const id = clearConfirmContactId; setClearConfirmContactId(null); performClearHistory(id); }}
          onCancel={() => setClearConfirmContactId(null)}
        />
      )}
      {clearNotice && (
        <AeroConfirmDialog
          title={t.roster.contextClearHistory}
          message={clearNotice}
          icon="ℹ️"
          confirmLabel="OK"
          onConfirm={() => setClearNotice(null)}
        />
      )}
      {contextMenu && (
        <div className="wlm-status-dropdown" style={{ position: 'fixed', top: contextMenu.y, left: contextMenu.x, zIndex: 10000 }}>
          <div className="dropdown-item" onClick={() => openChat(contextMenu.contactId)}>{t.roster.contextSendIM}</div>
          {contextMenu.contactId !== SYSTEM_BOT_ID && (
            <div className="dropdown-item" onClick={() => { handleOpenSafetyModal(contextMenu.contactId); setContextMenu(null); }}>
              🛡️ {t.chat.safetyNumberAction}
            </div>
          )}
          <div className="dropdown-item" onClick={() => handleClearHistory(contextMenu.contactId)}>{t.roster.contextClearHistory}</div>
          <div className="dropdown-item separator"></div>
          {contextMenu.contactId === SYSTEM_BOT_ID ? (
            // Contact de test virtuel : ni suppression ni blocage, on le masque (Options → Disposition)
            <div className="dropdown-item" onClick={() => { updateAppPrefs('layout', { showBot: false }); setContextMenu(null); }}>{t.roster.contextHideBot}</div>
          ) : (
            <>
              <div className="dropdown-item" onClick={() => handleDeleteContact(contextMenu.contactId)}>{t.roster.contextDelete}</div>
              {contacts.find(c => c.id === contextMenu.contactId)?.blocked ? (
                <div className="dropdown-item" onClick={() => handleBlockContact(contextMenu.contactId, false)}>{t.roster.contextUnblock}</div>
              ) : (
                <div className="dropdown-item" onClick={() => handleBlockContact(contextMenu.contactId, true)}>{t.roster.contextBlock}</div>
              )}
            </>
          )}
        </div>
      )}

      {updateBanner}

      {/* Toast de notification non-bloquante (persistance des clés, oubli appareil, etc.) */}
      {persistenceNotice && (
        <div className="wlm-toast-persistence" role="status" aria-live="polite">
          <div className="wlm-toast-content">
            <span className="wlm-toast-icon">ℹ</span>
            <span className="wlm-toast-text">{persistenceNotice}</span>
          </div>
          <button 
            type="button" 
            className="wlm-toast-close"
            onClick={() => setPersistenceNotice(null)}
            title={t.common.close}
          >
            ✕
          </button>
        </div>
      )}

      {/* Alertes et notifications desktop in-app rétro WLM */}
      <DesktopToastContainer
        toasts={toasts}
        onOpenChat={handleToastOpenChat}
        onDismiss={dismissToast}
      />
    </div>
  );
};

export default App;
