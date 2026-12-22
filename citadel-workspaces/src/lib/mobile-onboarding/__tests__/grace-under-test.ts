/**
 * A grace for the transport choice under test: a fresh presence over its own store, the page's
 * timing, and a clock whose sleep moves time on at once, so a grace is waited out without waiting.
 */
import { createValueStore } from '@/lib/value-store';
import { AGENT_PRESENCE_TIMING, UNKNOWN, type AgentPresence, type PresenceTiming } from '../agent-presence';
import { presenceTracker } from '../agent-presence-store';
import type { GraceDeps } from '../unanswered-grace';

export interface GraceUnderTest extends GraceDeps {
  /** Every sleep the choice asked for, in order. */
  readonly slept: number[];
}

export function graceUnderTest(timing: PresenceTiming = AGENT_PRESENCE_TIMING, startMs: number = 1_000_000): GraceUnderTest {
  let nowMs: number = startMs;
  const slept: number[] = [];
  return {
    presence: presenceTracker(createValueStore<AgentPresence>('agent-presence-under-test', UNKNOWN)),
    timing,
    clock: { now: (): number => nowMs, sleep: async (ms: number): Promise<void> => { slept.push(ms); nowMs += ms; } },
    slept,
  };
}
