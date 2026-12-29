/**
 * MessageInput Component
 *
 * The chat pane's composer: markdown toolbar and preview, the attach button and the type
 * selector, each shown only where the conversation's transport can carry it.
 */

import React, { forwardRef, useId, useRef } from 'react';
import { usePublishedHeight } from '@/hooks/use-published-height';
import { Textarea } from '@/components/ui/textarea';
import { shouldSendOnKey } from '@/components/chat/should-send-on-key';
import { Button } from '@/components/ui/button';
import { Lock, Send, Server } from 'lucide-react';
import { MarkdownToolbar } from '@/components/p2p/MarkdownToolbar';
import { ComposerAddMenu } from './ComposerAddMenu';
import type { RecentMenuProps } from './recent/RecentMenu';
import { ChatText } from '@/components/chat/shared/chat-text/ChatText';
import type { MessageType } from '@/types/message-protocol';
import { PAUSE_COPY } from '@/lib/p2p-pause/pause-copy';
import { awaitingAcceptPlaceholder } from '@/components/p2p/bubbles/awaiting-accept';
import type { ChatFeatures } from '@/lib/chat/transport/features';
import type { StagedFile } from '@/lib/chat/staged-files';
import { StagedFilesStrip } from './StagedFilesStrip';
import { useAutoGrow } from './auto-grow';
import { placeCard, type LinkCard } from '@/lib/chat/link-card/link-card';
import { LinkCardToSend } from '@/components/chat/shared/link-card/LinkCardView';

/** The kinds of message a composer offers, from what the conversation can carry. */
export function offeredTypes(features: Pick<ChatFeatures, 'markdown' | 'documents'>): MessageType[] {
  return [
    'text',
    ...(features.markdown ? ['markdown' as const] : []),
    ...(features.documents ? ['live_document' as const] : []),
  ];
}

interface MessageInputProps {
  /** What the conversation can carry: the selector offers only these, and attach needs files. */
  features: Pick<ChatFeatures, 'markdown' | 'documents' | 'files'>;
  /** The composer's test address, which specs of each kind of chat already use. */
  testId: string;
  inputMessage: string;
  messageType: MessageType;
  showMarkdownPreview: boolean;
  /** Paused: messages still send (they queue); files need the live link. */
  paused: boolean;
  /** A message is between submit and appearing in the transcript. */
  isSending: boolean;
  /** Nothing can be sent now, and the caller says why beside the box; what is typed stays in it. */
  sendOff?: boolean;
  /** The peer's name while they have not accepted: messages are held until they do; files need the link. */
  awaitingAcceptFrom: string | null;
  onInputChange: (value: string) => void;
  onInputFocus: () => void;
  onInputBlur: () => void;
  onSubmit: () => void;
  onFileClick: () => void;
  /** Files dropped or picked, waiting to go with the next Send; each has an x. */
  stagedFiles: readonly StagedFile[];
  onUnstageFile: (id: number) => void;
  /** The card of the link in the box, which goes with the next Send; null without one. */
  linkCard: LinkCard | null;
  onRemoveLinkCard: () => void;
  /** Where an attached file goes and who can read it, said under the composer; null without files. */
  fileDestination: string | null;
  /** Whether only the people in the conversation can read it: the line's mark is a lock, else the server's. */
  destinationEndToEnd: boolean;
  onFormat: (format: string, prefix: string, suffix: string) => void;
  onTogglePreview: () => void;
  onMessageTypeChange: (type: MessageType) => void;
  /** The chat's Recent list, for the "+" menu, where no header carries it; null otherwise. */
  recent: RecentMenuProps | null;
  /** Who or where the message goes, for the box's own words: "Message Platform reliability". */
  recipient: string;
}

export const MessageInput: React.ForwardRefExoticComponent<MessageInputProps & React.RefAttributes<HTMLTextAreaElement>> = forwardRef<HTMLTextAreaElement, MessageInputProps>(
  function MessageInput(
    {
      features,
      testId,
      inputMessage,
      messageType,
      showMarkdownPreview,
      paused,
      isSending,
      sendOff = false,
      awaitingAcceptFrom,
      onInputChange,
      onInputFocus,
      onInputBlur,
      onSubmit,
      onFileClick,
      stagedFiles,
      onUnstageFile,
      linkCard,
      onRemoveLinkCard,
      fileDestination,
      destinationEndToEnd,
      onFormat,
      onTogglePreview,
      onMessageTypeChange,
      recent,
      recipient,
    }: MessageInputProps,
    ref: React.ForwardedRef<HTMLTextAreaElement>
  ) {
    const destinationId: string = useId();
    const showsDestination: boolean = features.files && fileDestination !== null;
    const isMarkdownMode: boolean = messageType === 'markdown';
    const isLiveDocMode: boolean = messageType === 'live_document';
    // On a phone the kind-of-message bar is folded behind one button; it stays open while a kind
    // other than text is chosen, so the choice in force is never hidden. Desktop always shows it.
    const offered: MessageType[] = offeredTypes(features);

    const handleSubmit = (e: React.FormEvent): void => {
      e.preventDefault();
      if (!sendOff) onSubmit();
    };

    const getPlaceholder: () => string = (): string => {
      if (awaitingAcceptFrom !== null) return awaitingAcceptPlaceholder();
      if (paused) return PAUSE_COPY.composerPlaceholder;
      if (isMarkdownMode) return 'Type markdown message...';
      if (isLiveDocMode) return 'Document content (optional)...';
      return `Message ${recipient}`;
    };
    const textareaRef: React.RefCallback<HTMLTextAreaElement> = useAutoGrow(ref, inputMessage, getPlaceholder());
    // A desktop's toasts rise above the composer (ui/sonner): bottom-right is where Send is.
    const composer: React.RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
    usePublishedHeight(composer, true, '--composer-room');

    return (
      <div ref={composer} className="border-t border-border bg-background" data-surface="over" data-testid="chat-composer" data-composer="">
        {isMarkdownMode && showMarkdownPreview && inputMessage.trim() && (
          <div className="p-4 border-b border-border bg-background">
            <p className="text-xs text-muted-foreground mb-2">Preview:</p>
            <div className="bg-surface rounded-lg p-3 max-h-32 overflow-y-auto [overflow-wrap:anywhere]" data-testid="markdown-preview" role="region" aria-label="Message preview" tabIndex={0}>
              <ChatText content={inputMessage} format="markdown" tone="peer" />
            </div>
          </div>
        )}

        <div className="p-4 max-md:px-2 max-md:py-2" data-composer-row="">
          <StagedFilesStrip files={stagedFiles} onRemove={onUnstageFile} />
          {linkCard !== null && <LinkCardToSend {...placeCard(linkCard, linkCard.url)} onRemove={onRemoveLinkCard} />}
          <form onSubmit={handleSubmit} className="flex items-end gap-[12px] max-md:gap-[10px]">
            <ComposerAddMenu
              file={features.files ? { onClick: onFileClick, disabled: paused || awaitingAcceptFrom !== null, title: paused ? PAUSE_COPY.fileReason : 'Send a file', describedBy: showsDestination ? destinationId : undefined } : null}
              offered={offered} messageType={messageType} onMessageTypeChange={onMessageTypeChange} recent={recent}
            />
            {/* A textarea, matching the group composer.
                This was an <input> inside a form: Enter submitted natively,
                Shift+Enter could do nothing, and pasted newlines collapsed —
                so the first time somebody pasted a log excerpt or wrote two
                paragraphs to a DM, the product flattened it, while the SAME
                product handled it correctly one screen away. */}
            {/* One frame holds the formatting bar and the text, with one focus ring: the bar is the box's top row. */}
            <div className="flex min-w-0 flex-1 flex-col rounded-md border border-control-border bg-background focus-within:border-ring focus-within:ring-1 focus-within:ring-ring" data-composer-frame="">
            <MarkdownToolbar
              visible={isMarkdownMode}
              onFormat={onFormat}
              showPreview={showMarkdownPreview}
              onTogglePreview={onTogglePreview}
            />
            <Textarea
              ref={textareaRef}
              value={inputMessage}
              onChange={(e) => onInputChange(e.target.value)}
              onKeyDown={(e) => {
                if (shouldSendOnKey(e)) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
              onFocus={onInputFocus}
              onBlur={onInputBlur}
              placeholder={getPlaceholder()}
              // Addressed by id. When this became a Textarea -- the right
              // change; an <input> flattened pasted newlines -- every spec
              // still looked for `input[placeholder*="message"]`, which a
              // textarea is not. The warmup messages that every call and
              // reconnection test sends first have been going nowhere since,
              // reported as "not delivered", which reads as a protocol fault.
              data-testid={testId}
              rows={1}
              // One line, growing with the text to a cap (auto-grow.ts). The frame draws the border and the
              // ring; the right padding keeps text out from under an overlay scrollbar.
              className="resize-none max-h-[160px] min-h-[42px] border-0 py-[9px] pl-[12px] pr-[16px] [scrollbar-gutter:stable] bg-transparent text-foreground placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            </div>
            <Button
              type="submit"
              size="icon"
              // Icon-only, so it needs a name of its own: axe reports
              // `critical button-name` without it and a screen reader
              // announces nothing at all.
              aria-label="Send message"
              data-testid="chat-send"
              // isSending is the guard against a second Enter during the
              // send window -- peer registration and CheckState can take tens
              // of seconds, and the text is still in the field for all of it.
              disabled={isSending || sendOff || (!inputMessage.trim() && !isLiveDocMode && stagedFiles.length === 0)}
              aria-busy={isSending}
              className="h-[44px] w-[44px] shrink-0 bg-primary text-primary-foreground"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </Button>
          </form>
          {showsDestination && (
            // Who can read what is sent here, under the message box at every width and read out with the
            // attach row. A phone once only announced it for a direct chat; it wraps instead.
            <p id={destinationId} className="mt-[8px] flex min-w-0 items-start gap-[6px] text-xs text-muted-foreground" data-testid="attach-destination" data-while-typing="away">
              {destinationEndToEnd
                ? <Lock className="mt-[2px] h-[12px] w-[12px] shrink-0" aria-hidden="true" data-kept="end-to-end" />
                : <Server className="mt-[2px] h-[12px] w-[12px] shrink-0" aria-hidden="true" data-kept="server" />}
              <span className="min-w-0 text-balance">{fileDestination}</span>
            </p>
          )}
        </div>

      </div>
    );
  }
);
