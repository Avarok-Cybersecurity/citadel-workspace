/**
 * What volunteering is doing now (VOLUNTEER-RELAY.md §4.1): the tunnels in use against the limit,
 * the pairs relayed now, "Stop now" while it helps anyone, and the last starts and stops. The
 * count is announced to screen readers at most every ten seconds, so a busy volunteer does not
 * talk over everything.
 */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { rosterPeerName } from '@/lib/roster-peer-name';
import { amountCopy, STOP_REASON_COPY, VOLUNTEER_COPY, VOLUNTEER_PAGE_COPY } from '@/lib/volunteer/copy';
import { helpingPairs, type RecentEntry, type VolunteerActivity } from '@/lib/volunteer/tunnels';

const ANNOUNCE_EVERY_MS: number = 10_000;

function liveLine(activity: VolunteerActivity): string {
  const n: number = activity.helping.size;
  return n === 0 ? VOLUNTEER_COPY.idle : VOLUNTEER_COPY.helping(n, amountCopy(activity.forwardedBytes));
}

/** `text`, changed for screen readers no more than once per ANNOUNCE_EVERY_MS. */
function useThrottled(text: string): string {
  const [said, setSaid] = useState<string>(text);
  const last: React.MutableRefObject<number> = useRef<number>(0);
  useEffect((): (() => void) => {
    const wait: number = Math.max(0, last.current + ANNOUNCE_EVERY_MS - Date.now());
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => { last.current = Date.now(); setSaid(text); }, wait);
    return (): void => clearTimeout(timer);
  }, [text]);
  return said;
}

const pairLine = ([a, b]: readonly [bigint, bigint]): string => `${rosterPeerName(a)} ↔ ${rosterPeerName(b)}`;

function entryLine(entry: RecentEntry): string {
  const [a, b] = entry.between.map(rosterPeerName);
  return entry.stopped === null
    ? VOLUNTEER_COPY.started(a, b)
    : VOLUNTEER_COPY.stopped(a, b, STOP_REASON_COPY[entry.stopped.reason], amountCopy(entry.stopped.bytes));
}

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

interface Props {
  activity: VolunteerActivity;
  tunnelLimit: number;
  saving: boolean;
  onStop: () => void;
}

export function VolunteerStatus({ activity, tunnelLimit, saving, onStop }: Props): JSX.Element {
  const live: string = liveLine(activity);
  const announced: string = useThrottled(live);
  const pairs: Array<readonly [bigint, bigint]> = helpingPairs(activity);
  return (
    <div className="space-y-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-[8px]">
        <p className="text-sm" data-testid="volunteer-live">
          <span aria-hidden="true" className={pairs.length > 0 ? 'text-success-emphasis' : 'text-muted-foreground'}>● </span>{live}
        </p>
        <span className="sr-only" aria-live="polite">{announced}</span>
        {pairs.length > 0 && (
          <Button variant="outline" className="min-h-[44px]" disabled={saving} onClick={onStop} data-testid="volunteer-stop">
            {VOLUNTEER_COPY.stop}
          </Button>
        )}
      </div>
      <p className="text-sm">
        <span className="text-muted-foreground">{VOLUNTEER_PAGE_COPY.tunnelsTitle}: </span>
        <span className="tabular-nums" data-testid="volunteer-tunnels">{VOLUNTEER_PAGE_COPY.tunnels(pairs.length, tunnelLimit)}</span>
      </p>
      {pairs.length > 0 && (
        <div className="space-y-[4px]" data-testid="volunteer-relaying">
          <p className="text-xs font-medium text-muted-foreground">{VOLUNTEER_PAGE_COPY.relayingNow}</p>
          <ul className="space-y-[2px] text-sm">
            {pairs.map((pair: readonly [bigint, bigint]): JSX.Element => <li key={`${pair[0]}:${pair[1]}`} className="break-words">{pairLine(pair)}</li>)}
          </ul>
        </div>
      )}
      {activity.recent.length > 0 && (
        <div className="space-y-[4px]" data-testid="volunteer-recent">
          <p className="text-xs font-medium text-muted-foreground">{VOLUNTEER_COPY.recent}</p>
          <ul className="space-y-[2px] text-xs text-muted-foreground">
            {activity.recent.map((entry: RecentEntry, i: number): JSX.Element => (
              <li key={`${entry.at}-${i}`} className="break-words"><span className="tabular-nums">{timeOf(entry.at)}</span>  {entryLine(entry)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
