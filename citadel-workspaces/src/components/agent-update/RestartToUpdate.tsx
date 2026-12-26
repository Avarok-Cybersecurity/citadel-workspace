import { Button } from '@/components/ui/button';
import { startUpdate } from '@/lib/update/start-update';
import type { RestartControl } from './use-restart-to-update';

/** What installing costs, said beside the button: nothing a person has to redo. */
export const UPDATE_KEEPS_ACCOUNTS: string =
  'The agent restarts, which takes about a minute. Every account stays signed in.';

/**
 * "Update now" on the Updates tab: the same press as the update banner's (lib/update/start-update.ts),
 * so a newer page build waiting in this window is taken with it and the two land together. No
 * confirmation: the restart no longer signs anyone out, so there is nothing to agree to. Disabled
 * while the agent restarts.
 */
export function RestartToUpdate({ version, from, restart }: { version: string; from: string; restart: RestartControl }): JSX.Element {
  return (
    <Button size="sm" data-testid="agent-update-restart" disabled={restart.phase.kind === 'restarting'}
      onClick={(): void => { startUpdate({ version, from }); }}>
      Update now
    </Button>
  );
}
