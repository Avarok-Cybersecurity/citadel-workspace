/**
 * Test connection's state per saved server: testing, the agent's answer (its report or its
 * refusal), or no answer at all. One test at a time per server; a new test replaces the last result.
 */
import { useCallback, useState } from 'react';
import { describeFailure } from '@/lib/failure-message';
import type { TurnServersApi, TurnTestOutcome } from '@/lib/turn-servers/types';

export type TurnTestState =
  | { kind: 'testing' }
  | { kind: 'answered'; outcome: TurnTestOutcome }
  | { kind: 'no-answer'; message: string };

export interface TurnTests {
  tests: ReadonlyMap<string, TurnTestState>;
  run: (id: string) => Promise<void>;
}

export function useTurnTests(api: TurnServersApi): TurnTests {
  const [tests, setTests] = useState<ReadonlyMap<string, TurnTestState>>(new Map());
  const put = (id: string, state: TurnTestState): void =>
    setTests((m: ReadonlyMap<string, TurnTestState>): ReadonlyMap<string, TurnTestState> => new Map(m).set(id, state));
  const run: TurnTests['run'] = useCallback(async (id: string): Promise<void> => {
    put(id, { kind: 'testing' });
    try {
      put(id, { kind: 'answered', outcome: await api.test(id) });
    } catch (error: unknown) {
      put(id, { kind: 'no-answer', message: describeFailure(error, "This device's Citadel agent did not answer.") });
    }
  }, [api]);
  return { tests, run };
}
