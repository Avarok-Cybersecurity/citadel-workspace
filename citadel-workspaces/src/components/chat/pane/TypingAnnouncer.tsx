/**
 * What a screen reader hears about typing: "Ada is typing…", once each time someone starts, never
 * per keystroke (lib/chat/typing/typing-words). One for the pane, whatever kind of chat it holds
 * and whatever is on screen (a document can cover the transcript, and with it the bubble).
 * Permanently mounted, so the region exists before its text: a live region created together with
 * its content is announced inconsistently or not at all.
 */
import { useState } from 'react';
import type { Typist } from '@/lib/chat/transport/chat-transport';
import { nextTypingAnnouncement } from '@/lib/chat/typing/typing-words';

interface Heard {
  readonly typing: readonly Typist[];
  readonly text: string;
}

export function TypingAnnouncer({ typing }: { typing: readonly Typist[] }): JSX.Element {
  const [heard, setHeard] = useState<Heard>({ typing: [], text: '' });
  // Derived from the previous list as it changes, during render (React's pattern for state from props).
  if (heard.typing !== typing) setHeard({ typing, text: nextTypingAnnouncement(heard.typing, typing, heard.text) });
  return <span role="status" aria-live="polite" className="sr-only" data-testid="chat-typing-announcement">{heard.text}</span>;
}
