import { stillInCall, hasAnswered } from '@/lib/call/participant-presence';
import { useGuardedNavigate, type GuardedNavigate } from '@/hooks/use-guarded-navigate';
import { Mic, MicOff, PhoneOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { useIsMobile } from '@/hooks/use-mobile';
import { useCall } from '@/lib/call/call-context';
import { mediaControlsUsable, type ControlAvailability } from './call-control-availability';
import { useCallDuration } from './use-call-duration';
import { useRosterName } from './use-roster-name';
import { openCallHome } from './open-call-home';
import { CallEndsNotice } from './CallEndsNotice';
import { CallToggleButton } from './CallToggleButton';
import type { CallParticipant, CallState } from '@/lib/call/call-state';
import { cn } from '@/lib/utils';

/** The strip itself, mounted only while there is a running call to show. */
export function OngoingCallStrip({ call }: { call: CallState }): JSX.Element {
  const { leave, toggleMic } = useCall();
  const navigate: GuardedNavigate = useGuardedNavigate();
  const phone: boolean = useIsMobile();
  const duration: string = useCallDuration(call.status === 'active');
  const others: CallParticipant[] = [...call.participants.values()].filter(stillInCall);
  const onlyOther: string = useRosterName(others.length === 1 ? others[0].cid : null, others[0]?.username ?? '');

  // `participants` holds the other side only. Filtered the same way the header
  // filters, so the count here and what the user sees on Return agree.
  const who: string = others.length === 1 ? onlyOther : `${others.length} people`;

  // "In call with alice" was said while alice's phone was still ringing:
  // `invited` means rung, and that person may never pick up.
  const anyoneAnswered: boolean = others.some(hasAnswered);
  const mic: ControlAvailability = mediaControlsUsable(call.status);

  // Guarded: Return leaves the page an unsaved document may be open on (#102).
  const returnToCall = (): void => openCallHome(call.home, others[0], (to: string): void => { void navigate(to); });

  return (
    <>
    <CallEndsNotice />
    <div
      data-notice
      role="region"
      aria-label="Ongoing call"
      data-testid="ongoing-call-bar"
      className={cn(
        'flex shrink-0 items-center gap-[6px] border-b border-border bg-gradient-to-r from-primary/15 to-primary/5 pl-1 pr-2',
        phone ? 'min-h-[52px] py-1' : 'min-h-[40px] py-[2px]',
      )}
    >
      {/* The one sentence a reader needs, said when it changes; the clock stays out of it. */}
      <span role="status" aria-live="polite" className="sr-only">{anyoneAnswered ? 'In call with' : 'Calling'} {who}</span>
      <button
        type="button"
        onClick={returnToCall}
        aria-label={`Return to the call with ${who}`}
        data-testid="ongoing-call-return"
        className={cn('flex min-w-0 flex-1 items-center gap-[9px] rounded-[10px] px-2 text-left hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', phone ? 'min-h-[44px]' : 'min-h-[36px]')}
      >
        <MemberAvatar username={others.length === 1 ? others[0].username : who} name={who} className="h-[24px] w-[24px] text-xs" />
        <span className="flex min-w-0 flex-1 gap-[6px] truncate text-[13px]" aria-hidden="true">
          <b className="truncate font-semibold">{who}</b>
          <span className="opacity-60">·</span>
          <span className="tabular-nums text-muted-foreground">{duration}</span>
        </span>
        <span className="shrink-0 text-xs font-semibold text-primary-accent" aria-hidden="true">Return</span>
      </button>
      <CallToggleButton active={call.selfMedia.audio} onClick={(): void => void toggleMic()} disabled={!mic.usable} disabledReason={mic.reason}
        testId="ongoing-call-mic" label="Microphone" OnIcon={Mic} OffIcon={MicOff} tone="mute" size={phone ? 'phone' : 'desktop'} />
      <Button size="sm" variant="destructive" aria-label="Leave call" data-testid="ongoing-call-leave" onClick={() => void leave()}
        className={cn('shrink-0 rounded-full px-0', phone ? 'h-[44px] w-[44px]' : 'h-[36px] w-[36px]')}>
        <PhoneOff className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
    </>
  );
}
