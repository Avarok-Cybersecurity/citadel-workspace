/**
 * What a bubble's menu holds: the reaction bar, then the actions that work on this message.
 *
 * Only what the conversation can really do is listed. Reply everywhere; Copy and Select where
 * the bubble is text; Edit and Delete on the reader's own message where the transport can change
 * one after sending; Info always (time, delivery, id). There is no link to a message and no
 * forward in this app, so neither is offered.
 */
import { useState } from 'react';
import { Copy, Edit2, Info, Reply, TextSelect, Trash2 } from 'lucide-react';
import { ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import { MessageStatusDetails } from '@/components/p2p/bubbles/MessageStatusDetails';
import { useDeliveryOverdue } from '@/components/p2p/bubbles/use-delivery-overdue';
import type { PaneMessage } from '@/lib/chat/transport/chat-transport';
import type { ReactionBinding } from '../reactions/reaction-binding';
import { ReactionBar } from './ReactionBar';

export interface BubbleActions {
  onReply?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  /** Null where the bubble shows something other than its text (a file card). */
  onCopy: (() => void) | null;
  onSelectText: (() => void) | null;
}

interface BubbleMenuContentProps {
  message: PaneMessage;
  isOwn: boolean;
  actions: BubbleActions;
  reactions: ReactionBinding | undefined;
  onCloseAutoFocus: (event: Event) => void;
}

/** 44px rows, in px (the root font is 14px, so h-11 would be 38.5px). */
const ROW: string = 'min-h-[44px] gap-3 rounded-lg px-3 text-sm';

export function BubbleMenuContent({ message, isOwn, actions, reactions, onCloseAutoFocus }: BubbleMenuContentProps): JSX.Element {
  const [expanded, setExpanded] = useState<boolean>(false);
  const [info, setInfo] = useState<boolean>(false);
  const overdue: boolean = useDeliveryOverdue(message);
  const { onReply, onEdit, onDelete, onCopy, onSelectText } = actions;
  return (
    <ContextMenuContent
      onCloseAutoFocus={onCloseAutoFocus}
      collisionPadding={8}
      aria-label="Message actions"
      data-testid="bubble-menu"
      // A transparent holder for two cards (the reactions and the actions); the cards are the floating layers.
      data-surface="none"
      className="flex w-[236px] flex-col gap-2 overflow-visible border-0 bg-transparent p-0 shadow-none"
    >
      {reactions && <ReactionBar binding={reactions} expanded={expanded} onExpand={(): void => setExpanded(true)} />}
      <div data-surface="float" className="rounded-2xl border border-border bg-popover p-1 text-popover-foreground shadow-lg">
        {onReply && (
          <ContextMenuItem onSelect={onReply} className={ROW}>
            <Reply className="h-4 w-4" aria-hidden="true" />Reply
          </ContextMenuItem>
        )}
        {onCopy && (
          <ContextMenuItem onSelect={onCopy} className={ROW} data-testid="bubble-copy">
            <Copy className="h-4 w-4" aria-hidden="true" />Copy text
          </ContextMenuItem>
        )}
        {onSelectText && (
          <ContextMenuItem onSelect={onSelectText} className={ROW}>
            <TextSelect className="h-4 w-4" aria-hidden="true" />Select text
          </ContextMenuItem>
        )}
        {isOwn && onEdit && (
          <ContextMenuItem onSelect={onEdit} className={ROW}>
            <Edit2 className="h-4 w-4" aria-hidden="true" />Edit
          </ContextMenuItem>
        )}
        <ContextMenuItem
          onSelect={(event: Event): void => { event.preventDefault(); setInfo((open: boolean): boolean => !open); }}
          aria-expanded={info}
          className={ROW}
        >
          <Info className="h-4 w-4" aria-hidden="true" />Info
        </ContextMenuItem>
        {info && (
          <div className="mx-1 mb-1 rounded-md border border-border bg-background p-2" data-testid="bubble-info">
            <MessageStatusDetails message={message} isOwn={isOwn} overdue={overdue} />
          </div>
        )}
        {isOwn && onDelete && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={onDelete} className={`${ROW} text-destructive-emphasis focus:text-destructive-emphasis`}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />Delete
            </ContextMenuItem>
          </>
        )}
      </div>
    </ContextMenuContent>
  );
}
