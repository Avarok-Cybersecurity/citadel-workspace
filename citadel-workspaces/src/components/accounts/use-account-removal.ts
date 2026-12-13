/**
 * "Remove" for any list of accounts: the confirmation, the rows being removed, the removal itself
 * (lib/accounts/remove-account.ts) and the toast that says what happened. One code path for every
 * place that offers it.
 */
import { useCallback, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { removeAccount, removalToast, type RemoveAccountIO, type RemovalResult, type RemovalToast } from '@/lib/accounts/remove-account';
import { recovery } from '@/lib/recovery-route/recovery';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import type { RemovalCandidate } from './RemoveAccountDialog';

export interface AccountRemoval {
  /** The account the confirmation asks about; null when it is closed. */
  candidate: RemovalCandidate | null;
  ask: (candidate: RemovalCandidate) => void;
  cancel: () => void;
  confirm: (candidate: RemovalCandidate) => void;
  isRemoving: (username: string, server: string) => boolean;
}

const keyOf = (username: string, server: string): string => `${server}\u0000${username}`;

/** `deregisterTimeoutMs`: how long the server is asked to delete the account (lib/timeout-constants). */
export function useAccountRemoval(io: RemoveAccountIO, deregisterTimeoutMs: number, onSettled: () => void): AccountRemoval {
  const { toast } = useToast();
  const [candidate, setCandidate] = useState<RemovalCandidate | null>(null);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set<string>());
  const mark = (key: string, on: boolean): void => setRemoving((was: ReadonlySet<string>): ReadonlySet<string> => {
    const next: Set<string> = new Set<string>(was);
    if (on) next.add(key); else next.delete(key);
    return next;
  });
  const confirm: (chosen: RemovalCandidate) => void = useCallback((chosen: RemovalCandidate): void => {
    const run = (): Promise<void> => {
      const key: string = keyOf(chosen.username, chosen.server);
      mark(key, true);
      const failed = (title: string, description: string | undefined): void =>
        recoveryToast(recovery('action.failed', { retry: run }), { title, description });
      return removeAccount(io, chosen, deregisterTimeoutMs).then(
        (result: RemovalResult): void => {
          const said: RemovalToast = removalToast(result);
          if (said.failed) failed(said.title, said.description);
          else toast({ title: said.title, description: said.description });
        },
        (error: unknown): void => failed("Couldn't remove the account", error instanceof Error ? error.message : String(error)),
      ).finally((): void => { mark(key, false); onSettled(); });
    };
    setCandidate(null);
    void run();
  }, [io, deregisterTimeoutMs, toast, onSettled]);
  return {
    candidate,
    ask: setCandidate,
    cancel: (): void => setCandidate(null),
    confirm,
    isRemoving: (username: string, server: string): boolean => removing.has(keyOf(username, server)),
  };
}
