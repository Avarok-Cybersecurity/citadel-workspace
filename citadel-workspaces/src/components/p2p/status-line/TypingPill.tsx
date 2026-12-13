/**
 * "Typing", drawn as a pill the size of the security chip holding three dots in a staggered wave
 * (Lite motion: a gentle pulse; reduced motion: still dots and the word). Always laid out, fading
 * and scaling in place, so nothing on the line moves. On a desktop it keeps its own slot at the
 * line's end; on a phone (`compact`) it shares presence's slot and crossfades with it (someone
 * typing is online), and under reduced motion says the word alone. Decoration only: the header's
 * live region says who is typing.
 */
import '@/styles/typing-pill.css';
import { STATUS_PILL } from './pill';

export function TypingPill({ typing, compact }: { typing: boolean; compact: boolean }): JSX.Element {
  return (
    <span aria-hidden="true" data-testid="chat-typing-pill" data-typing={typing} data-compact={compact}
      className={`${STATUS_PILL} typing-pill border-transparent bg-primary/15 text-primary-accent ${typing ? 'opacity-100 scale-100' : 'opacity-0 scale-90'}`}>
      <span className="typing-dots"><span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" /></span>
      <span className="typing-word">typing</span>
    </span>
  );
}
