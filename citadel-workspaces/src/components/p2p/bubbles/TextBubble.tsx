import { useMemo, type ReactNode } from 'react';
import type { ReplyableBubbleProps } from './types';
import { BubbleFrame } from './BubbleFrame';
import { ChatText } from '@/components/chat/shared/chat-text/ChatText';
import { formatOf } from '@/components/chat/shared/chat-text/chat-format';
import { cardOfMessage, type PlacedCard } from '@/lib/chat/link-card/link-card';
import { LinkCardInMessage } from '@/components/chat/shared/link-card/LinkCardView';
import { WorkspaceLinkCard } from '@/components/chat/shared/link-card/WorkspaceLinkCard';
import { workspaceLinkIn } from '@/lib/share/workspace-link-card';

/**
 * A text or markdown message, or -- given `children` -- what a message carries instead of text (a
 * shared file's card), which replaces the text and is not copied as it.
 */
export function TextBubble({ children, ...props }: ReplyableBubbleProps & { children?: ReactNode }): JSX.Element {
  const { content, status, link_preview: carried } = props.message;
  const placed: PlacedCard | null = useMemo((): PlacedCard | null => cardOfMessage(content, carried), [content, carried]);
  // A link into the workspace: this reader's own card, asked with their session; never the sender's.
  const inWorkspace: string | null = useMemo((): string | null => workspaceLinkIn(content, window.location.origin), [content]);
  const body: ReactNode = children ?? (
    <>
      {/* Your own message that failed is drawn on the pale surface (getBubbleStyles), not on your colour. */}
      <ChatText content={content} format={formatOf(props.message)} tone={props.isOwn && status !== 'failed' ? 'own' : 'peer'} />
      {placed !== null && <LinkCardInMessage {...placed} />}
      {inWorkspace !== null && <WorkspaceLinkCard href={inWorkspace} />}
    </>
  );
  // Copy gives the markdown as written: pasted into another composer, it renders the same.
  return <BubbleFrame {...props} body={body} copyText={children === undefined ? content : null} />;
}
