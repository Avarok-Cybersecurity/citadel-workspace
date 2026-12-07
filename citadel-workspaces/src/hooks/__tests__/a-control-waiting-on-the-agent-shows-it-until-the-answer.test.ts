import { describe, expect, it } from 'vitest';
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { useAgentAction, type AgentAction } from '../use-agent-action';

interface Deferred { promise: Promise<string>; resolve(v: string): void; reject(e: unknown): void }
function deferred(): Deferred {
  let resolve: (v: string) => void = (): void => undefined;
  let reject: (e: unknown) => void = (): void => undefined;
  const promise: Promise<string> = new Promise<string>((res: (v: string) => void, rej: (e: unknown) => void): void => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('useAgentAction', () => {
  it('is pending from the press until the answer arrives', async () => {
    const h: RenderHookResult<AgentAction, unknown> = renderHook((): AgentAction => useAgentAction());
    const answer: Deferred = deferred();
    let result: Promise<string | undefined> = Promise.resolve(undefined);
    act((): void => { result = h.result.current.run((): Promise<string> => answer.promise); });
    expect(h.result.current.pending).toBe(true);
    await act(async (): Promise<void> => { answer.resolve('ConnectSuccess'); await result; });
    expect(h.result.current.pending).toBe(false);
    await expect(result).resolves.toBe('ConnectSuccess');
  });

  it('stops being pending on a failure and hands the failure to the caller', async () => {
    const h: RenderHookResult<AgentAction, unknown> = renderHook((): AgentAction => useAgentAction());
    const answer: Deferred = deferred();
    let result: Promise<string | undefined> = Promise.resolve(undefined);
    act((): void => { result = h.result.current.run((): Promise<string> => answer.promise); });
    const failure: Error = new Error('The agent did not start.');
    await act(async (): Promise<void> => { answer.reject(failure); await result.catch((): undefined => undefined); });
    expect(h.result.current.pending).toBe(false);
    await expect(result).rejects.toBe(failure);
  });

  it('refuses a second press while the first is pending, before any re-render', async () => {
    const h: RenderHookResult<AgentAction, unknown> = renderHook((): AgentAction => useAgentAction());
    const answer: Deferred = deferred();
    let calls: number = 0;
    const action: () => Promise<string> = (): Promise<string> => { calls += 1; return answer.promise; };
    let first: Promise<string | undefined> = Promise.resolve(undefined);
    let second: Promise<string | undefined> = Promise.resolve(undefined);
    act((): void => {
      const run: AgentAction['run'] = h.result.current.run;
      first = run(action);
      second = run(action);
    });
    await expect(second).resolves.toBeUndefined();
    await act(async (): Promise<void> => { answer.resolve('ok'); await first; });
    expect(calls).toBe(1);
  });
});
