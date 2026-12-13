/**
 * "Typing", drawn as a pill the size of the security chip holding three dots in a staggered wave
 * (Lite motion: a gentle pulse; reduced motion: still dots and the word). Where the line has room
 * (`reserve`, a desktop) it is always laid out and fades and scales in place, so nothing on the
 * line moves; a phone's line has no room to hold an empty slot, so there it enters at the line's
 * end, after everything else, and under reduced motion says the word alone (the still dots and the
 * word together cut the peer's presence at 390px). Decoration only: the header's live region says who is typing.
 */
import '@/styles/typing-pill.css';
import { STATUS_PILL } from './pill';

export function TypingPill({ typing, reserve }: { typing: boolean; reserve: boolean }): JSX.Element | null {
  if (!reserve && !typing) return null;
  return (
    <span aria-hidden="true" data-testid="chat-typing-pill" data-typing={typing} data-compact={!reserve}
      className={`${STATUS_PILL} typing-pill border-transparent bg-primary/15 text-primary-accent ${reserve ? '' : 'typing-pill-enter'} ${typing ? 'opacity-100 scale-100' : 'opacity-0 scale-90'}`}>
      <span className="typing-dots"><span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" /></span>
      <span className="typing-word">typing</span>
    </span>
  );
}
