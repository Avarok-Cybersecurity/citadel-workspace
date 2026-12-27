/**
 * On the first screen, while an earlier tunnel's kill switch blocks this computer and nobody is
 * signed in: why signing in may not work, when blocking ends, and how to end it. Asked of the agent
 * every few seconds while it is on screen; nothing is shown where the agent does not say that this
 * computer is blocked. Loaded only in a build with the VPN (FirstScreen.tsx).
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { VpnBlock, VpnBlockFailureReason } from 'citadel-internal-service-wasm-client';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { debugLog } from '@/lib/debug-config';
import { useAgentVpn } from '@/lib/vpn/use-agent-vpn';
import { BLOCK_COPY } from '@/lib/vpn/block-copy';
import { endBlock, readBlock, type BlockAnswer } from '@/lib/vpn/block';

const ASK_EVERY_MS: number = 5_000;

type Failed = VpnBlockFailureReason | 'NoAnswer';

const FAILED_COPY: Readonly<Record<Exclude<Failed, 'NotBuilt'>, string>> = {
  UserNotChecked: BLOCK_COPY.userNotChecked,
  InUseHere: BLOCK_COPY.inUse,
  HelperNotAnswering: BLOCK_COPY.helperSilent,
  NoAnswer: BLOCK_COPY.noAnswer,
};

/** What ends it without this page: the agent's command, where it has one. */
function WayOut({ command }: { command: string | null }): JSX.Element | null {
  if (command === null) return null;
  return <p className="break-words text-muted-foreground" data-testid="vpn-block-way-out">{BLOCK_COPY.wayOut.before}<code>{command}</code>{BLOCK_COPY.wayOut.after}</p>;
}

export function VpnBlockNotice(): JSX.Element | null {
  const built: boolean = useAgentVpn() !== null;
  const [block, setBlock] = useState<VpnBlock | null>(null);
  const [ending, setEnding] = useState<boolean>(false);
  const [failed, setFailed] = useState<Failed | null>(null);
  const [ended, setEnded] = useState<VpnBlock | null>(null);
  // An answer asked for before "End blocking" is about the block it ended.
  const endings: MutableRefObject<number> = useRef<number>(0);

  useEffect((): (() => void) | undefined => {
    if (!built) { setBlock(null); return undefined; }
    let live: boolean = true;
    const look = (): void => {
      if (document.visibilityState === 'hidden') return;
      const asked: number = endings.current;
      const heard = (now: VpnBlock | null): void => { if (live && asked === endings.current) setBlock(now); };
      readBlock().then(
        (answer: BlockAnswer): void => heard(answer.ok && answer.block.blocked ? answer.block : null),
        (error: unknown): void => { debugLog('VpnBlockNotice', 'The agent did not say whether this computer is blocked', error); heard(null); },
      );
    };
    look();
    const timer: ReturnType<typeof setInterval> = setInterval(look, ASK_EVERY_MS);
    document.addEventListener('visibilitychange', look);
    return (): void => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, [built]);

  const end: () => void = useCallback((): void => {
    setEnding(true);
    setFailed(null);
    endBlock().then(
      (answer: BlockAnswer): void => {
        if (!answer.ok) { setFailed(answer.failure.reason); return; }
        endings.current += 1;
        setBlock(null);
        setEnded(answer.block);
      },
      (error: unknown): void => { debugLog('VpnBlockNotice', 'Ending the block was not answered', error); setFailed('NoAnswer'); },
    ).finally((): void => setEnding(false));
  }, []);

  if (block === null) {
    return ended === null ? null : <p role="status" className="text-sm text-foreground" data-testid="vpn-block-ended">{ended.may_come_back ? BLOCK_COPY.mayComeBack : BLOCK_COPY.ended}</p>;
  }
  const secondsLeft: number | null = block.ends_utc_ms === null ? null : (Number(block.ends_utc_ms) - Date.now()) / 1_000;
  const refusedHere: boolean = failed === 'UserNotChecked' || failed === 'InUseHere';
  return (
    <section role="status" data-testid="vpn-block-notice" className="flex items-start gap-[12px] rounded-lg border border-border bg-card p-[16px] text-sm text-foreground lg:max-w-[420px]">
      <ShieldAlert className="mt-[2px] h-[18px] w-[18px] shrink-0 text-warning-emphasis" aria-hidden="true" />
      <div className="min-w-0 space-y-[8px]">
        <h2 className="font-semibold">{BLOCK_COPY.title}</h2>
        <p>{BLOCK_COPY.why}</p>
        {secondsLeft !== null && secondsLeft > 0 && <p data-testid="vpn-block-ends">{BLOCK_COPY.ends(secondsLeft)}</p>}
        {block.workspace_answered === false && <p data-testid="vpn-block-unanswered">{BLOCK_COPY.unanswered}</p>}
        {failed !== null && failed !== 'NotBuilt' && <p data-testid="vpn-block-failed">{FAILED_COPY[failed]}</p>}
        {!refusedHere && (
          <>
            <Button type="button" variant="outline" size="sm" className="min-h-[44px] md:min-h-[32px]" disabled={ending} onClick={end}>{ending ? BLOCK_COPY.ending : BLOCK_COPY.end}</Button>
            <p className="text-muted-foreground">{BLOCK_COPY.then}</p>
          </>
        )}
        {failed !== 'InUseHere' && <WayOut command={block.turn_off_command} />}
      </div>
    </section>
  );
}

export default VpnBlockNotice;
