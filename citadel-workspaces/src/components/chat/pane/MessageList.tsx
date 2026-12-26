/**
 * MessageList Component
 *
 * The scrollable transcript of any conversation the chat pane shows: a direct chat, a node
 * channel or a peer group. Who wrote each message comes from the message itself (its `author`,
 * stamped by the transport), never from comparing identities here.
 */

import React, { Fragment, forwardRef, useMemo } from 'react';
import { UnreadDivider } from '@/components/chat/shared/UnreadDivider';
import { groupMessagesByDate, quoteP2PReply } from '@/components/chat/shared';
import { DateSeparator } from '@/components/chat/shared/DateSeparator';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { MessageBubble } from '@/components/p2p/bubbles';
import { SeenByRow } from '@/components/chat/seen-by/SeenByRow';
import { AwaitingAcceptContext } from '@/components/p2p/bubbles/awaiting-accept';
import { DeliveryTicksContext } from '@/components/p2p/bubbles/delivery-ticks';
import { reactionChips, type ReactionChip } from '@/lib/reactions/reaction-emojis';
import type { ReactionBinding } from '@/components/chat/shared/reactions/reaction-binding';
import type { ChatDocumentLink } from '@/components/p2p/hooks/useP2PTabs';
import type { ChatMessage, Typist } from '@/lib/chat/transport/chat-transport';
import { TypingBubble } from './TypingBubble';
import { renderKeyOf } from '@/lib/chat/transport/reconcile-list';
import { MISSING_HISTORY_TEXT, type MissingHistory } from '@/lib/chat/transport/missing-history';

interface MessageListProps {
  messages: ChatMessage[];
  /** The empty transcript's sentence, as the transport words it. */
  greeting: string;
  /** Above the greeting in an empty transcript; null shows the greeting alone. */
  emptyHeading: string | null;
  /** Each message shows its sender's name and picture; false where every message is the reader's (the scratchpad). */
  namesSenders: boolean;
  /** The reader's own messages carry delivery ticks (the transport's `deliveryTicks`). */
  deliveryTicks: boolean;
  /** The reader's cid, for which reactions are theirs; null before the session has one. */
  selfCid: bigint | null;
  /** A reactor's name; the reader is "You". */
  reactorName: (cid: bigint) => string;
  isLoadingMore: boolean;
  /** True until the stored history has been read; see useP2PMessages. */
  isLoadingHistory: boolean;
  hasMorePages: boolean;
  /** Part of this history is not with the agent that answers; null when all of it is. */
  missing: MissingHistory | null;
  /** Reads the next older page; see useP2PMessages. */
  onLoadOlder: () => void;
  /** Why the last older page could not be read, or null. */
  olderPagesError: string | null;
  onScroll: (event: React.UIEvent<HTMLDivElement>) => void;
  onRetryMessage: (message: ChatMessage) => void;
  onOpenDocument: (link: ChatDocumentLink) => void;
  onAcceptTransfer: (transferId: string) => Promise<void>;
  onDeclineTransfer: (transferId: string) => Promise<void>;
  onCancelTransfer: (transferId: string) => Promise<void>;
  onOpenFile: (transferId: string) => void;
  /** Null where the conversation's messages cannot be changed once sent. */
  onEditMessage: ((messageId: string, content: string) => void) | null;
  onDeleteMessage: ((messageId: string) => void) | null;
  onReplyMessage: (messageId: string) => void;
  /** Focus the composer after a bubble's Edit or Reply; see chat/shared/menu-focus-handoff. */
  focusComposer: () => void;
  /** Null where the conversation carries no reactions. */
  onReactMessage: ((messageId: string, emoji: string) => void) | null;
  /** The reaction bar's emojis, most used first; and the count that ranks them, kept on each add. */
  frequentReactions: readonly string[];
  onReactionAdded: (emoji: string) => void;
  /** The counterpart's name while they have not accepted; their pending bubbles say they are waiting. */
  awaitingAcceptFrom: string | null;
  /** The first message unread when the chat opened; the "New messages" divider sits above it. */
  unreadFromId: string | null;
  /** Whoever is typing now: a bubble of dots under the newest message. Null where nobody can type
   * at the other end (the scratchpad): no bubble is drawn at all. */
  typing: readonly Typist[] | null;
}

const authorOf = (m: ChatMessage): string => m.author.name;

export const MessageList: React.ForwardRefExoticComponent<MessageListProps & React.RefAttributes<HTMLDivElement>> = forwardRef<HTMLDivElement, MessageListProps>(
  function MessageList(
    {
      messages, greeting, emptyHeading, namesSenders, deliveryTicks, selfCid, reactorName,
      isLoadingMore, isLoadingHistory, hasMorePages, missing, onLoadOlder, olderPagesError,
      onScroll, onRetryMessage, onOpenDocument,
      onAcceptTransfer, onDeclineTransfer, onCancelTransfer, onOpenFile,
      onEditMessage, onDeleteMessage, onReplyMessage, focusComposer, onReactMessage, frequentReactions, onReactionAdded,
      awaitingAcceptFrom, unreadFromId, typing,
    }: MessageListProps,
    ref: React.ForwardedRef<HTMLDivElement>
  ) {
    // Memoised: the composer's text is lifted above this list, so EVERY keystroke re-renders it,
    // and without the memo that regrouped the whole conversation on each one.
    const messagesByDate: Record<string, ChatMessage[]> = useMemo(() => groupMessagesByDate(messages), [messages]);

    // What each reply quotes, looked up among the messages already loaded.
    const byId: Map<string, ChatMessage> = useMemo(
      () => new Map(messages.map((m: ChatMessage): [string, ChatMessage] => [m.id, m])),
      [messages],
    );
    const reactionsFor = (m: ChatMessage): ReactionBinding | undefined => {
      if (onReactMessage === null) return undefined;
      const chips: ReactionChip[] = reactionChips(m.reactions, selfCid);
      const onReact = (emoji: string): void => {
        // A use is an add: taking a reaction back is not choosing that emoji again.
        if (!chips.some((c: ReactionChip): boolean => c.emoji === emoji && c.mine)) onReactionAdded(emoji);
        onReactMessage(m.id, emoji);
      };
      return { chips, nameFor: reactorName, onReact, frequent: frequentReactions };
    };

    return (
      <AwaitingAcceptContext.Provider value={awaitingAcceptFrom}>
      <DeliveryTicksContext.Provider value={deliveryTicks}>
      <ScrollArea className="flex-1 p-4" ref={ref} onScroll={onScroll} data-message-list="">
        {/*
        role="log" carries an implicit aria-live="polite" and aria-relevant="additions", the pattern
        for a running transcript: a message that arrives while you are elsewhere on the page is
        announced instead of sitting there silently. It pre-exists its content on purpose: a live
        region created together with a full back-scroll is either read whole or dropped.
        */}
        <div className="space-y-4" role="log" aria-label="Conversation">
          {isLoadingMore && (
            <div className="flex justify-center py-2">
              <div className="text-sm text-muted-foreground">Loading older messages...</div>
            </div>
          )}
          {/* A control, not only "scroll up": a newest page too short to overflow the view
              cannot be scrolled, and older pages were then out of reach. */}
          {hasMorePages && !isLoadingMore && (
            <div className="flex flex-col items-center gap-1 py-2">
              <Button variant="ghost" size="sm" className="min-h-[44px]" onClick={onLoadOlder}>
                Load older messages
              </Button>
              {olderPagesError && <p className="text-xs text-destructive" role="alert">{olderPagesError}</p>}
            </div>
          )}
          {/* Where the history ends for now, and never an empty chat as if there were none. */}
          {missing !== null && !hasMorePages && !isLoadingHistory && (
            <p className="mx-auto max-w-sm py-2 text-center text-xs text-muted-foreground" data-testid="chat-missing-history">{MISSING_HISTORY_TEXT[missing]}</p>
          )}
          {messages.length === 0 && missing === null && !isLoadingMore && !isLoadingHistory && (
            // A blank void reads as a screen that failed to load.
            <div className="flex flex-col items-center justify-center gap-1 py-16 text-center">
              {emptyHeading !== null && <p className="text-sm text-foreground" data-testid="chat-empty-heading">{emptyHeading}</p>}
              <p className="text-xs text-muted-foreground">{greeting}</p>
            </div>
          )}
          {Object.entries(messagesByDate).map(([date, dayMessages]) => (
            <div key={date}>
              <DateSeparator date={date} />
              {/* The rows carry no margin of their own, and `space-y-4` above spaces the DAYS.
                  Without this gap every message sat flush against the one over it -- most
                  visibly a plain message under a live-document bubble, or under a message
                  with reaction chips (see check-chat-polish-geometry). */}
              <div className="flex flex-col gap-[14px]">
              {dayMessages.map((message: ChatMessage) => (
              <Fragment key={renderKeyOf(message)}>
              {message.id === unreadFromId && <UnreadDivider />}
              <MessageBubble
                message={message}
                isOwn={message.author.own}
                quoted={message.reply_to ? quoteP2PReply(message.reply_to, byId, authorOf) : null}
                onRetry={() => onRetryMessage(message)}
                onOpenDocument={onOpenDocument}
                onAcceptTransfer={onAcceptTransfer}
                onDeclineTransfer={onDeclineTransfer}
                onCancelTransfer={onCancelTransfer}
                onOpenFile={onOpenFile}
                showSenderName={namesSenders}
                showSenderAvatar={namesSenders}
                senderName={message.author.name}
                senderUsername={message.author.username ?? undefined}
                onEdit={onEditMessage === null ? undefined : (): void => onEditMessage(message.id, message.content)}
                onDelete={onDeleteMessage === null ? undefined : (): void => onDeleteMessage(message.id)}
                onReply={(): void => onReplyMessage(message.id)}
                focusComposer={focusComposer}
                reactions={reactionsFor(message)}
              />
              <SeenByRow messageId={message.id} />
              </Fragment>
              ))}
              </div>
            </div>
          ))}
        </div>
        {/* Outside the log: the dots are not a message to announce (TypingAnnouncer says who started). */}
        {typing !== null && <TypingBubble typing={typing} namesSenders={namesSenders} />}
      </ScrollArea>
      </DeliveryTicksContext.Provider>
      </AwaitingAcceptContext.Provider>
    );
  }
);
