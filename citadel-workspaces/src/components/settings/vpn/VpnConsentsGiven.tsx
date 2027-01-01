/**
 * Consent given is consent that can be taken back (03 §3.7): under "Handled by", each agreement this
 * account holds, the workspace's servers and each person by name, with its own way to stop. Taking
 * it back is the agent's WithdrawWorkspace / WithdrawPerson; the page records nothing itself.
 */
import { Button } from '@/components/ui/button';
import { CONSENT_COPY } from '@/lib/vpn/copy';
import type { GivenSubject } from '@/lib/vpn/consent';
import { SETTING_BLOCK } from '../setting-row';

interface Props {
  given: readonly GivenSubject[];
  busy: boolean;
  onWithdraw: (subject: GivenSubject) => void;
}

const label = (s: GivenSubject): string => (s.kind === 'workspace' ? CONSENT_COPY.withdrawWorkspace(s.workspace) : CONSENT_COPY.withdrawPerson(s.name));

export function VpnConsentsGiven({ given, busy, onWithdraw }: Props): JSX.Element | null {
  if (given.length === 0) return null;
  return (
    <div className={SETTING_BLOCK} data-testid="vpn-consents">
      <p className="text-xs text-muted-foreground">{CONSENT_COPY.given}</p>
      <div className="flex flex-wrap gap-[8px]">
        {given.map((s: GivenSubject): JSX.Element => (
          <Button key={s.kind === 'workspace' ? 'workspace' : s.cid.toString()} type="button" variant="outline" size="sm"
            className="h-auto min-h-[44px] max-w-full whitespace-normal break-words py-[6px] text-left md:min-h-[32px]" disabled={busy} onClick={(): void => onWithdraw(s)}>{label(s)}</Button>
        ))}
      </div>
    </div>
  );
}
