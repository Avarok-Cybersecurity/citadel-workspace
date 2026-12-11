import type { PaneMessage } from '@/lib/chat/transport/chat-transport';
import type { QuotedMessage } from '@/components/chat/shared/reply-quote';
import type { ReactionBinding } from '@/components/chat/shared/reactions/reaction-binding';
import type { ChatDocumentLink } from '../hooks/useP2PTabs';

export interface BaseBubbleProps {
  message: PaneMessage;
  isOwn: boolean;
  onRetry?: () => void;

  // Group mode display options
  showSenderName?: boolean;     // Show sender name above message (group mode)
  showSenderAvatar?: boolean;   // Show avatar for other users' messages
  senderName?: string;          // Display name for sender
  senderUsername?: string;      // Roster key for the sender's picture; senderName is for reading

  // Message actions (group mode)
  onEdit?: () => void;
  onDelete?: () => void;
  onReply?: () => void;
  /** Focus the composer after Edit or Reply; see chat/shared/menu-focus-handoff. */
  focusComposer?: () => void;
  /** Absent where reactions are not offered; see ReactionChips. */
  reactions?: ReactionBinding;
}

/** Text and markdown bubbles, the two a reply can be composed as. */
export interface ReplyableBubbleProps extends BaseBubbleProps {
  /** The message `message.reply_to` names, or `null` when it is not loaded. */
  quoted: QuotedMessage | null;
}

export interface LiveDocumentBubbleProps extends BaseBubbleProps {
  onOpenDocument?: (link: ChatDocumentLink) => void;
}

export interface FileTransferBubbleProps extends BaseBubbleProps {
  onAccept?: (transferId: string) => void;
  onDecline?: (transferId: string) => void;
  onCancel?: (transferId: string) => void;
  onOpen?: (downloadPath: string) => void;
}

// Shared bubble styles
export function getBubbleStyles(isOwn: boolean, isFailed: boolean): string {
  // Tokens, not literal white. Light mode is a shipped, user-selectable theme,
  // and `--surface` there is 96% lightness — so `bg-surface text-white` put white
  // on near-white at roughly 1.08:1. A light-mode user whose message failed to
  // send could not read what they had tried to say. `bg-primary text-white`
  // happened to look right only because --primary is dark in both themes.
  // The corner beside the sender is the tighter one, so a bubble points at who said it.
  if (isOwn) {
    return isFailed
      ? 'rounded-tr-[6px] bg-surface text-foreground border border-destructive/30'
      : 'rounded-tr-[6px] bg-primary text-primary-foreground';
  }
  return 'rounded-tl-[6px] bg-surface text-foreground';
}

export function getBubbleContainerStyles(isOwn: boolean): string {
  return `flex ${isOwn ? 'justify-end' : 'justify-start'}`;
}

/**
 * How wide a message bubble may get.
 *
 * One constant because bubbles in the SAME thread stopped at two different right
 * edges depending on their content: text and markdown at 80%, file transfers and
 * live documents at 70%. Group messages used a third value for identical text.
 * It is the row's: the bubble, its picture and its menu's button share it.
 * Nothing decided that — it is what happens when a number is retyped at each
 * site.
 */
export const BUBBLE_MAX_WIDTH: string = 'max-w-[min(680px,92%)]';

/**
 * The bubble's own box, every kind of message: its shape, and where its text may break.
 *
 * `overflow-wrap: anywhere`, inherited by everything inside: a hash, a URL or a path has no place
 * to break, and `break-words` (overflow-wrap: break-word) breaks one only after the bubble has been
 * sized to it, since it leaves the text's min-content width whole. A bubble is sized to its
 * content (a flex item, shrink-wrapped), so a 64-hex hash made a bubble as wide as the hash: in a
 * docked conversation an own bubble ran past the left edge and was cut there. `anywhere` lets the
 * min-content width break, so the bubble stops at BUBBLE_MAX_WIDTH and the hash wraps inside it.
 *
 * `max-w-full` for what cannot break: a table scrolls inside its bubble, but your own bubble is
 * sized to its content (its column is not stretched), and it grew to the table's width, 357 of 390px.
 */
export const BUBBLE_BOX: string = 'min-w-0 max-w-full rounded-[16px] px-[12px] py-[8px] [overflow-wrap:anywhere]';
