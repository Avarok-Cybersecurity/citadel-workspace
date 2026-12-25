/**
 * A handover carries the window's values (saved accounts, passkeys, contact requests) only to an
 * installed agent whose greeting says it takes them; an older one would refuse every record.
 */
import { describe, expect, it } from 'vitest';
import { greetedPageValues, readGreetingFacts, type AgentFacts } from '../agent-facts';
import { createValueStore, type ValueStore } from '@/lib/value-store';

/** A timer the test fires by hand. */
interface ManualTimer { schedule: (run: () => void, ms: number) => () => void; fire: () => void }

function manualTimer(): ManualTimer {
  let pending: (() => void) | null = null;
  return {
    schedule: (run: () => void): (() => void) => { pending = run; return (): void => { pending = null; }; },
    fire: (): void => pending?.(),
  };
}

const greeted = (greeting: Record<string, unknown>): AgentFacts => readGreetingFacts({ types_hash: 'h', ...greeting });

describe('which agent takes the page values', () => {
  // Control: read `takes_kept_messages` instead of `takes_page_values` in readGreetingFacts → this fails.
  it('reads the greeting, and an agent that does not say takes none', async () => {
    const timer: ManualTimer = manualTimer();
    expect(await greetedPageValues(createValueStore('t', greeted({ takes_page_values: true })), 1, timer.schedule)).toBe('takes-page-values');
    expect(await greetedPageValues(createValueStore('t', greeted({ takes_kept_messages: true })), 1, timer.schedule)).toBe('predates-page-values');
  });

  it('gives the file keys only to an agent that lends them in turn', async () => {
    const timer: ManualTimer = manualTimer();
    expect(await greetedPageValues(createValueStore('t', greeted({ takes_page_values: true, lends_file_keys: true })), 1, timer.schedule)).toBe('lends-file-keys');
    expect(await greetedPageValues(createValueStore('t', greeted({ takes_page_values: true, lends_file_keys: 'yes' })), 1, timer.schedule)).toBe('takes-page-values');
  });

  // Control: resolve at once from the facts as they are → the answer is given before the greeting, and this fails.
  it('waits for a greeting not read yet, and answers from it', async () => {
    const timer: ManualTimer = manualTimer();
    const facts: ValueStore<AgentFacts> = createValueStore<AgentFacts>('t', {});
    const answer: Promise<string> = greetedPageValues(facts, 1, timer.schedule);
    facts.set(greeted({ takes_page_values: true }));
    expect(await answer).toBe('takes-page-values');
  });

  it('takes an agent that never greets to predate them, so they stay in the browser', async () => {
    const timer: ManualTimer = manualTimer();
    const answer: Promise<string> = greetedPageValues(createValueStore<AgentFacts>('t', {}), 1, timer.schedule);
    timer.fire();
    expect(await answer).toBe('predates-page-values');
  });
});
