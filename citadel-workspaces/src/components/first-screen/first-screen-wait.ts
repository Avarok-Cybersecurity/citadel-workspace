/**
 * What the first screen's card says while the device's accounts are not yet known (owner-approved
 * design, 2026-12-14). The card is on screen from the first frame; the waiting happens inside it.
 *
 * - `still`, under AGENT_PILL_DELAY_MS: the sign-in form's silhouette, nothing moving, nothing said.
 *   A fast start never flickers, by the same rule as the agent pill.
 * - `connecting`, to AGENT_GRACE_MS: one quiet line in the card ("Connecting to Citadel Agent…").
 * - `unreachable`, from AGENT_GRACE_MS: the connection dialog's turn; behind it, and after it is
 *   closed, the card keeps "Can’t reach Citadel Agent" and Try again.
 *
 * Both marks are the agent pill's own (agent-restart.ts, agent-grace.ts): this screen and every
 * other page wait the same time before saying the agent cannot be reached.
 */
import { useEffect, useState } from 'react';
import { AGENT_PILL_DELAY_MS } from '@/lib/reconnect/agent-restart';
import { AGENT_GRACE_MS } from '@/lib/reconnect/agent-grace';

export type CardWait = 'still' | 'connecting' | 'unreachable';

/** The card's word `elapsedMs` after the first screen was drawn, while the accounts are not known. */
export function cardWaitAt(elapsedMs: number): CardWait {
  if (elapsedMs < AGENT_PILL_DELAY_MS) return 'still';
  return elapsedMs < AGENT_GRACE_MS ? 'connecting' : 'unreachable';
}

/** cardWaitAt on the page's clock, counted from mount; it stops counting once `waiting` is false. */
export function useCardWait(waiting: boolean): CardWait {
  const [wait, setWait] = useState<CardWait>('still');
  useEffect((): (() => void) | undefined => {
    if (!waiting) return undefined;
    const marks: number[] = [AGENT_PILL_DELAY_MS, AGENT_GRACE_MS].map((at: number): number =>
      window.setTimeout((): void => setWait(cardWaitAt(at)), at));
    return (): void => { for (const mark of marks) window.clearTimeout(mark); };
  }, [waiting]);
  return wait;
}
