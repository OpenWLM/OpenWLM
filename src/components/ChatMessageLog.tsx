import React from 'react';
import { useI18n } from '../i18n';
import { isSystemLine } from '../utils/systemLine';
import { formatNickname } from '../utils/NicknameFormatter';
import { resolveMessageSide } from '../utils/MessageIdentity';
import FileTransferCard, { isImageFile } from './FileTransferCard';
import VoiceClipPlayer from './VoiceClipPlayer';
import { SYSTEM_BOT_ID, SYSTEM_BOT_CONTACT, type Contact, type Message, type MessageStyle } from '../types';
import type { PrivateKeySource } from '../utils/Security';
import { useAppPrefs } from '../utils/appPrefs';

/**
 * Journal des messages de la conversation active + actions rapides de test pour OpenWLM.
 * Présentation pure : les messages, le contact, les callbacks (renvoi, action assistant) et
 * le rendu riche du corps (`renderMessageContent`, gardé dans `App` car lié aux émoticônes)
 * sont fournis en props. Les helpers purs (resolveMessageSide, isImageFile, formatNickname)
 * sont importés directement.
 */

interface ChatMessageLogProps {
  messages: Message[];
  activeChatId: number;
  contacts: Contact[];
  myId: number | undefined;
  selfDisplayName: string;
  myPrivateKeyJwk: PrivateKeySource | null | undefined;
  chatEndRef: React.RefObject<HTMLDivElement | null>;
  onResend: (chatId: number, clientMsgId: string) => void;
  onAssistantAction: (action: 'emo' | 'wizz' | 'sons' | 'morpion' | 'puissance4' | 'help') => void;
  /** `senderId` : les émoticônes personnalisées reçues ne s'appliquent qu'aux messages de leur expéditeur. */
  renderMessageContent: (text: string, style?: MessageStyle | null, senderId?: number) => React.ReactNode;
  /** Rejoue un clin d'œil reçu (quand la lecture automatique est désactivée). */
  onPlayWink?: (winkId: string) => void;
  /** Le serveur a des messages plus anciens que ceux affichés. */
  hasOlder?: boolean;
  onLoadOlder?: (chatId: number) => void;
}

const ChatMessageLogInner: React.FC<ChatMessageLogProps> = ({
  messages,
  activeChatId,
  contacts,
  myId,
  selfDisplayName,
  myPrivateKeyJwk,
  chatEndRef,
  onResend,
  onAssistantAction,
  renderMessageContent,
  onPlayWink,
  hasOlder,
  onLoadOlder
}) => {
  const { t } = useI18n();
  // Options → Messages : afficher l'heure des messages
  const showTimestamps = useAppPrefs().messages.showTimestamps;

  return (
    <>
      {/* Historique des messages (Scrollable) */}
      <div className="chat-log-scroll">
        {hasOlder && onLoadOlder && (
          <div className="msg-load-older">
            <button type="button" className="win-btn" data-testid="load-older" onClick={() => onLoadOlder(activeChatId)}>
              {t.chat.loadOlderMessages}
            </button>
          </div>
        )}
        {messages.map((m, i) => {
          const messageSide = resolveMessageSide(m, myId);
          const isSender = messageSide === 'self';
          const activeContact = activeChatId === SYSTEM_BOT_ID ? SYSTEM_BOT_CONTACT : contacts.find(c => c.id === activeChatId);
          const senderDisplayName = isSender
            ? selfDisplayName
            : (messageSide === 'unknown'
                ? t.chat.unknownSender
                : (m.sender && m.sender !== 'Contact' ? m.sender : (activeContact?.nickname || activeContact?.username || m.sender || 'Contact')));

          const isImage = isImageFile(m.fileData);
          const fileHeaderLabel = isSender
            ? (isImage ? t.chat.youSentImage : t.chat.youSentFile)
            : (isImage ? t.chat.contactSentImage.replace('{name}', senderDisplayName) : t.chat.contactSentFile.replace('{name}', senderDisplayName));

          return (
          // Clé stable : avec l'index, après un tri ou une insertion, l'état d'une carte (image
          // déchiffrée) restait attaché à la mauvaise ligne
          <div key={m.mid ?? (m.id !== undefined ? `id-${m.id}` : m.clientMsgId ?? `i-${i}`)} className="msg-line">
             {isSystemLine(m) ? (
               <div className="msg-system">
                 {m.text}
                 {m.winkId && onPlayWink && (
                   <button type="button" className="msg-wink-play" onClick={() => onPlayWink(m.winkId!)}>{t.chat.playWink}</button>
                 )}
               </div>
             ) : (
               <>
                 <div className={`msg-name ${isSender ? 'me' : ''}`}>
                   <span>{m.fileData ? formatNickname(fileHeaderLabel) : m.action ? null : <>{formatNickname(senderDisplayName)} {t.chat.says}</>}</span>
                   {m.time && showTimestamps && <span className="msg-time">{m.time}</span>}
                   {isSender && activeChatId !== SYSTEM_BOT_ID && m._failed && (
                     <span className="msg-send-failed" role="alert">
                       <span
                         title={
                           m._failed === 'offline_private' ? t.chat.sendFailedOfflinePrivate :
                           m._failed === 'too_large' ? t.chat.sendFailedTooLarge :
                           (m._failReason || t.chat.sendFailedGeneric)
                         }
                       >
                         ⚠ {t.chat.notSent}
                       </span>
                       {m._failed !== 'too_large' && m.clientMsgId && (
                         <button
                           type="button"
                           className="msg-resend-btn"
                           onClick={() => onResend(activeChatId, m.clientMsgId as string)}
                         >
                           {t.chat.resend}
                         </button>
                       )}
                     </span>
                   )}
                   {isSender && activeChatId !== SYSTEM_BOT_ID && !m._failed && (
                     <span
                       className={`msg-status-badge status-${m.delivery_status || (m._isPending ? 'pending' : 'sent')}`}
                       title={
                         m.delivery_status === 'read' ? t.chat.statusRead :
                         m.delivery_status === 'delivered' ? t.chat.statusDelivered :
                         t.chat.statusSent
                       }
                     >
                       {m.delivery_status === 'read' ? '✓✓' : (m.delivery_status === 'delivered' ? '✓✓' : '✓')}
                     </span>
                   )}
                 </div>
                 {isSender && (m._failed === 'offline_private' || m._failed === 'too_large') && (
                   <div className="msg-send-failed-detail">
                     {m._failed === 'offline_private' ? t.chat.sendFailedOfflinePrivate : t.chat.sendFailedTooLarge}
                   </div>
                 )}
                 {(m._auth === 'invalid' || m._auth === 'plaintext' || m._auth === 'unsigned-legacy' || m._auth === 'unverifiable') ? (
                   <div className="msg-rejected" role="alert">
                     ⛔ {m._auth === 'plaintext' ? t.chat.authRejectedPlaintext
                       : m._auth === 'unsigned-legacy' ? t.chat.authUnsignedLegacy
                       : m._auth === 'unverifiable' ? t.chat.authUnverifiable
                       : m._authCode === 'clock' ? t.chat.authRejectedClock
                       : t.chat.authRejectedInvalid}
                   </div>
                 ) : m.fileData ? (
                   <FileTransferCard
                     fileData={m.fileData}
                     myPrivateKey={myPrivateKeyJwk}
                     isSender={isSender}
                   />
                 ) : m.audio ? (
                   <VoiceClipPlayer src={m.audio} />
                 ) : m.action ? (
                   // /me : « * Pseudo texte »
                   <div className="msg-action" data-testid="msg-action">* {formatNickname(senderDisplayName)} {renderMessageContent(m.text, m.style, Number(m.sender_id ?? m.senderId))}</div>
                 ) : (
                   renderMessageContent(m.text, m.style, Number(m.sender_id ?? m.senderId))
                 )}
               </>
             )}
          </div>
        );
        })}
        <div ref={chatEndRef} />
      </div>

      {/* Actions rapides de test pour OpenWLM */}
      {activeChatId === SYSTEM_BOT_ID && (
        <div className="wlm-bot-quick-actions">
          <button type="button" className="wlm-chip-btn" onClick={() => onAssistantAction('emo')} title={t.bot.chipEmoticons}>
            {t.bot.chipEmoticons}
          </button>
          <button type="button" className="wlm-chip-btn" onClick={() => onAssistantAction('wizz')} title={t.bot.chipWizz}>
            {t.bot.chipWizz}
          </button>
          <button type="button" className="wlm-chip-btn" onClick={() => onAssistantAction('sons')} title={t.bot.chipSounds}>
            {t.bot.chipSounds}
          </button>
          <button type="button" className="wlm-chip-btn" onClick={() => onAssistantAction('morpion')} title={t.bot.chipMorpion}>
            {t.bot.chipMorpion}
          </button>
          <button type="button" className="wlm-chip-btn" onClick={() => onAssistantAction('puissance4')} title={t.bot.chipPuissance4}>
            {t.bot.chipPuissance4}
          </button>
          <button type="button" className="wlm-chip-btn" onClick={() => onAssistantAction('help')} title={t.bot.chipHelp}>
            {t.bot.chipHelp}
          </button>
        </div>
      )}
    </>
  );
};

/**
 * Mémoïsé : `App` se rend à chaque frappe dans le champ de saisie ; sans cela, tout le journal
 * (émoticônisation de chaque message) était recalculé à chaque caractère tapé.
 */
export const ChatMessageLog = React.memo(ChatMessageLogInner);
