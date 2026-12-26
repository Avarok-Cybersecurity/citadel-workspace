/**
 * The in-call header's status line: a live dot, a ping or a spinner, the words for the call's
 * state, the timer and, on a desktop, the path and who is muted. One polite live region announces
 * the transitions (calling, connected, reconnecting, reconnected) and never the timer.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Radio, Route } from 'lucide-react';
import { STILL_CONNECTING_AFTER_MS } from '@/lib/call/call-constants';
import { callStatusWords, phaseAnnouncement, type CallPhase } from '@/lib/call/call-layout-mode';
import type { ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import { cn } from '@/lib/utils';
import { useCallDuration } from './use-call-duration';

interface CallStripStatusProps {
  phase: CallPhase;
  title: string;
  group: boolean;
  count: number;
  video: boolean;
  /** Direct or Relayed, for a 1:1 call whose path is known; null hides the chip. */
  path: ChatPathLabel | null;
  muted: string | null;
  phone: boolean;
  /** Opens the network path dialog from the chip; without it the chip only explains. */
  onOpenPath?: () => void;
}

const CHIP: string = 'inline-flex items-center gap-1 rounded-full border border-border bg-background/60 py-px pl-[6px] pr-[7px] text-[11.5px]';

/** Direct or Relayed; with `onOpenPath` it is the button that opens the network path dialog. */
function PathChip({ path, onOpenPath }: { path: ChatPathLabel; onOpenPath?: () => void }): JSX.Element {
  const explained: string | undefined = path.kind === 'relayed' ? `${path.tooltip ?? path.text}. Still end-to-end encrypted.` : path.tooltip ?? undefined;
  const words: JSX.Element = (
    <>
      {path.kind === 'relayed' ? <Radio className="h-3 w-3" aria-hidden="true" /> : <Route className="h-3 w-3" aria-hidden="true" />}
      {/* The chip cannot shrink below its word, so on a column too narrow for the state, the clock and
          the word (CallHeaderStrip's size container) the word stands aside and the icon stays: the
          path dialog is still one tap away, and the chip no longer lies under the call's controls. */}
      <span className="[@container(max-width:219px)]:sr-only">{path.kind === 'relayed' ? 'Relayed' : 'Direct'}</span>
    </>
  );
  const className: string = cn(CHIP, path.kind === 'relayed' && 'border-dashed');
  if (onOpenPath === undefined) return <span title={explained} className={className} data-testid="call-path-chip">{words}</span>;
  return (
    <button type="button" title={explained} onClick={onOpenPath} aria-haspopup="dialog" data-testid="call-path-chip"
      aria-label={`${path.kind === 'relayed' ? 'Relayed' : 'Direct'}. Show the network path`}
      className={cn(className, 'hover:border-primary-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}>
      {words}
    </button>
  );
}

const TESTID: Readonly<Record<CallPhase, string>> = {
  incoming: 'incoming-call-kind', ringing: 'call-ringing', connecting: 'call-connecting', active: 'call-status-words',
  reconnecting: 'call-reconnecting', failed: 'call-failed-words', ended: 'call-ended-words',
};

function useSlow(connecting: boolean): boolean {
  const [slow, setSlow] = useState<boolean>(false);
  useEffect(() => {
    setSlow(false);
    if (!connecting) return undefined;
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => setSlow(true), STILL_CONNECTING_AFTER_MS);
    return (): void => clearTimeout(timer);
  }, [connecting]);
  return slow;
}

/** Said once per change, populated after mount: a live region created with its text is often not read. */
function useAnnouncement(phase: CallPhase, title: string): string {
  const previous: MutableRefObject<CallPhase | null> = useRef<CallPhase | null>(null);
  const [said, setSaid] = useState<string>('');
  useEffect(() => {
    const next: string | null = phaseAnnouncement(phase, previous.current, title);
    previous.current = phase;
    if (next === null) return undefined;
    const id: number = window.setTimeout((): void => setSaid(next), 100);
    return (): void => window.clearTimeout(id);
  }, [phase, title]);
  return said;
}

function Indicator({ phase }: { phase: CallPhase }): JSX.Element | null {
  if (phase === 'reconnecting') {
    // The ring turns inside a still box: a turning square's corners would push the row's edges.
    return (
      <span aria-hidden="true" className="block h-[11px] w-[11px] shrink-0">
        <span className="block h-full w-full animate-spin rounded-full border-2 border-warning-emphasis/30 border-t-warning-emphasis" />
      </span>
    );
  }
  if (phase === 'active' || phase === 'connecting') {
    return (
      <span className="relative flex h-[7px] w-[7px] shrink-0" aria-hidden="true">
        <span className={cn('absolute inline-flex h-full w-full rounded-full bg-primary-accent opacity-60', phase === 'connecting' ? 'motion-safe:animate-ping' : 'call-live-dot')} />
        <span className="relative inline-flex h-[7px] w-[7px] rounded-full bg-primary-accent" />
      </span>
    );
  }
  return null;
}

export function CallStripStatus({ phase, title, group, count, video, path, muted, phone, onOpenPath }: CallStripStatusProps): JSX.Element {
  const slow: boolean = useSlow(phase === 'connecting');
  const timing: boolean = phase === 'active' || phase === 'reconnecting';
  // The clock keeps running through a reconnect: the call has not ended.
  const duration: string = useCallDuration(timing);
  const said: string = useAnnouncement(phase, title);
  const words: string = callStatusWords({ phase, group, count, slow, video });
  const tone: string = phase === 'reconnecting' ? 'text-warning-emphasis' : phase === 'failed' ? 'text-destructive-emphasis' : 'text-primary-accent';
  return (
    <span className="flex min-w-0 items-center gap-[6px] whitespace-nowrap text-xs text-muted-foreground" data-testid="call-status">
      <Indicator phase={phase} />
      <span className={cn('min-w-0 truncate font-medium', tone)} data-testid={TESTID[phase]}>{words}</span>
      {timing && (
        // Hidden from readers: a live value that ticks once a second makes a reader unusable. The
        // clock gives way first on a narrow header; the state words truncate only after it is gone.
        <span aria-hidden="true" className="min-w-0 shrink-[999] truncate">
          <span className="opacity-60">·</span>
          <span className="ml-[6px] tabular-nums" aria-hidden="true" data-testid="call-duration">{duration}</span>
        </span>
      )}
      {!phone && path !== null && path.kind !== 'reconnecting' && timing && (
        <>
          <span aria-hidden="true" className="opacity-60">·</span>
          <PathChip path={path} onOpenPath={onOpenPath} />
        </>
      )}
      {!phone && muted !== null && (
        <>
          <span aria-hidden="true" className="opacity-60">·</span>
          <span className="truncate font-medium text-destructive-emphasis" data-testid="call-muted-note">{muted}</span>
        </>
      )}
      <span role="status" aria-live="polite" className="sr-only" data-testid="call-announcement">{said}</span>
    </span>
  );
}
