import { useState, type JSX } from 'react';
import { Loader2 } from 'lucide-react';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { Button } from '@/components/ui/button';
import type { ControlPlane } from '@/lib/onboarding/control-plane-client';
import { askForNewCode, untilText, type ReissueGrant, type ReissueOutcome } from '@/lib/onboarding/claim-reissue';
import { useReissueGrant } from '@/lib/onboarding/use-reissue-grant';
import { recovery } from '@/lib/recovery-route/recovery';
import { browserSealedSecrets } from '@/lib/sealed-secret';
import { debugLog } from '@/lib/debug-config';

/** `over`: asking again cannot help. */
interface Refusal { readonly message: string; readonly over: boolean }

export interface ClaimCodeReissueProps {
  readonly api: Pick<ControlPlane, 'reissueClaimCode'>;
  readonly workspaceHost: string;
  readonly onIssued: (claimCode: string) => void;
}

/**
 * The claim code is lost: get a new one here, or say plainly where one can be had. Which of the
 * two depends on whether this browser created the workspace less than 24 hours ago.
 */
export function ClaimCodeReissue({ api, workspaceHost, onIssued }: ClaimCodeReissueProps): JSX.Element | null {
  const { grant, drop } = useReissueGrant(workspaceHost);
  const [asking, setAsking] = useState<boolean>(false);
  const [refused, setRefused] = useState<Refusal | undefined>(undefined);
  if (grant === undefined) return null;

  const ask = async (held: ReissueGrant): Promise<void> => {
    setAsking(true);
    try {
      const outcome: ReissueOutcome = await askForNewCode(api, browserSealedSecrets, workspaceHost, held);
      if (outcome.kind === 'issued') onIssued(outcome.code.claimCode);
      else {
        setRefused({ message: outcome.message, over: outcome.ended });
        if (outcome.ended) drop();
      }
    } catch (error: unknown) {
      debugLog('ClaimCodeReissue', 'asking for a new code failed:', error);
      setRefused({ message: 'A new claim code could not be issued. Please try again.', over: false });
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-border p-3 text-sm text-muted-foreground" data-testid="claim-reissue">
      <p className="font-medium text-foreground">Lost the claim code?</p>
      {refused !== undefined ? (
        <RecoveryNotice
          message={refused.message}
          recovery={refused.over || grant === null
            ? recovery('claim-code.reissue.over', { dismiss: () => setRefused(undefined) })
            : recovery('claim-code.reissue.failed', { retry: () => ask(grant) })}
        />
      ) : grant !== null ? (
        <>
          <p>
            This browser created the workspace, so it can get a new code {untilText(grant.until)}, as long as nobody has
            claimed it. The old code stops working.
          </p>
          <Button type="button" variant="outline" disabled={asking} onClick={() => { void ask(grant); }} data-testid="claim-reissue-button" className="h-11 w-full gap-2 text-foreground sm:w-auto">
            {asking && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {asking ? 'Getting a new code…' : 'Get a new claim code'}
          </Button>
        </>
      ) : (
        <p>
          A new code can be had only in the browser that created the workspace, for 24 hours after its first code was shown and
          while nobody owns it. If that is another browser or device, open this workspace there. If the time has passed,
          create a new workspace at a different address.
        </p>
      )}
    </div>
  );
}
