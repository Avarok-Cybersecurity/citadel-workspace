/**
 * What each piece of a markdown message is drawn as. Sizes and spacing are chat-text.css's.
 */
import type { ReactNode } from 'react';
import type { Components } from 'react-markdown';
import { Square, SquareCheck } from 'lucide-react';
import { documentAnchor, DocumentLink } from '@/components/shared/DocumentLink';

/** A table wider than the bubble scrolls inside it, and the keyboard can scroll it too. */
function ChatTable({ children }: { children?: ReactNode }): JSX.Element {
  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a box that scrolls must take focus, or the keyboard cannot reach its far columns
  return <div className="chat-table" role="group" aria-label="Table" tabIndex={0}><table>{children}</table></div>;
}

/** A task's box says whether it is done; it is the sender's, so it is a mark and not a control. */
function TaskMark({ checked }: { checked?: boolean }): JSX.Element {
  const Mark: typeof Square = checked === true ? SquareCheck : Square;
  return <Mark className="chat-task" role="img" aria-label={checked === true ? 'Done' : 'Not done'} />;
}

/**
 * A picture on another site is a link to it. Fetching it would tell that site who opened this chat
 * and when, and the app's content policy refuses it anyway, which drew a broken picture.
 */
function ChatPicture({ src, alt }: { src?: string; alt?: string }): JSX.Element {
  const own: boolean = src !== undefined && src !== '' && new URL(src, window.location.href).origin === window.location.origin;
  return own ? <img src={src} alt={alt ?? ''} /> : <DocumentLink href={src}>{alt === undefined || alt === '' ? src : alt}</DocumentLink>;
}

export const MARKDOWN_ELEMENTS: Components = {
  a: documentAnchor,
  img: ({ src, alt }) => <ChatPicture src={src} alt={alt} />,
  input: ({ checked }) => <TaskMark checked={checked} />,
  table: ({ children }) => <ChatTable>{children}</ChatTable>,
};
