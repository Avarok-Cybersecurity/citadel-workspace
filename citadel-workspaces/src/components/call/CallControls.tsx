import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { ChevronDown, Gauge, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Video, VideoOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CallMediaKinds } from '@/types/p2p-commands';
import { CALL_BUTTON_SIZE, CallToggleButton } from './CallToggleButton';

interface CallControlsProps {
  media: CallMediaKinds;
  /** False while the call is still connecting; leaving must stay available. */
  canToggleVideo: boolean;
  /** False when there is no live call to mute into. See call-control-availability. */
  canToggleMic: boolean;
  /** Why the microphone cannot be toggled. Same reasoning as `videoBlockedReason`. */
  micBlockedReason?: string;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  /** Absent where the browser cannot share a screen; the control is then hidden. */
  onToggleScreenShare?: () => void;
  /**
   * False while somebody ELSE is sharing.
   *
   * One screen at a time, decided here rather than by whoever presses first:
   * two shares would fight over the stage, and the person who loses would not
   * know why their share went nowhere.
   */
  canShareScreen?: boolean;
  /**
   * Why the screen share cannot be used, in words a person can act on.
   *
   * A dimmed control that says nothing is a dead end: the user presses it,
   * nothing happens, and there is nowhere to find out why. Naming the reason
   * turns "broken" into "not yet".
   */
  shareBlockedReason?: string;
  /** Why the camera cannot be toggled. Same reasoning as above. */
  videoBlockedReason?: string;
  /** Opens the video-quality settings. Absent hides the control. */
  onOpenVideoSettings?: () => void;
  onLeave: () => void;
  /** A call still ringing out is cancelled, not ended. */
  leaveAs?: 'end' | 'cancel';
  /** Your own voice activity, drawn as a ring on the mic. */
  speaking?: boolean;
  /** The speaker picker, where the browser can route audio; absent otherwise. */
  output?: ReactNode;
  /**
   * A phone keeps three 44px targets -- Mic, More, End -- and the rest sit in an in-flow tray
   * (CallMoreTray) that this opens. Absent on a desktop, which has room for every control.
   */
  more?: { open: boolean; onToggle: () => void; trayId: string };
}

/**
 * The in-call control row, in the conversation header.
 *
 * Mic · Output · Share screen · Camera · End, in reach order. One control surface for the whole
 * call: the stage below the header is media only, so there is exactly one mic and one End on
 * screen at any time. Share and Camera are the doors to the expanded view.
 */
export function CallControls({
  media,
  canToggleVideo,
  canToggleMic,
  micBlockedReason,
  onToggleMic,
  onToggleCamera,
  onToggleScreenShare,
  canShareScreen = false,
  shareBlockedReason,
  videoBlockedReason,
  onOpenVideoSettings,
  onLeave,
  leaveAs = 'end',
  speaking = false,
  output,
  more,
}: CallControlsProps): JSX.Element {
  const size: 'desktop' | 'phone' = more ? 'phone' : 'desktop';
  return (
    <div className={cn('flex shrink-0 items-center', more ? 'gap-[6px]' : 'gap-1')} data-testid="call-controls">
      <CallToggleButton
        active={media.audio}
        onClick={onToggleMic}
        disabled={!canToggleMic}
        disabledReason={micBlockedReason}
        testId="call-toggle-mic"
        label="Microphone"
        OnIcon={Mic}
        OffIcon={MicOff}
        tone="mute"
        speaking={speaking}
        size={size}
      />

      {more ? (
        <Button
          variant="ghost"
          size="icon"
          onClick={more.onToggle}
          aria-expanded={more.open}
          aria-controls={more.trayId}
          aria-label="More call controls"
          data-testid="call-more"
          className={cn(CALL_BUTTON_SIZE.phone, 'shrink-0 rounded-full text-foreground', more.open && 'bg-surface')}
        >
          <ChevronDown className={cn('h-4 w-4 transition-transform', more.open && 'rotate-180')} aria-hidden="true" />
        </Button>
      ) : (
        <>
          {output}
          {onToggleScreenShare && (
            <CallToggleButton
              active={media.screen}
              onClick={onToggleScreenShare}
              disabled={!canShareScreen && !media.screen}
              disabledReason={shareBlockedReason}
              testId="call-toggle-screen"
              label="Screen share"
              OnIcon={MonitorX}
              OffIcon={MonitorUp}
              tone="media"
              size={size}
            />
          )}
          <CallToggleButton
            active={media.video}
            onClick={onToggleCamera}
            disabled={!canToggleVideo}
            disabledReason={videoBlockedReason}
            testId="call-toggle-camera"
            label="Camera"
            OnIcon={Video}
            OffIcon={VideoOff}
            tone="media"
            size={size}
          />
          {onOpenVideoSettings && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onOpenVideoSettings}
              data-testid="call-video-settings"
              aria-label="Video quality"
              title="Video quality"
              className={cn(CALL_BUTTON_SIZE.desktop, 'shrink-0 rounded-full text-muted-foreground hover:bg-surface hover:text-foreground')}
            >
              <Gauge className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </>
      )}

      <LeaveButton onLeave={onLeave} leaveAs={leaveAs} phone={Boolean(more)} />
    </div>
  );
}

/** End (or Cancel, while ringing): a labelled pill on a desktop, a 44px named icon on a phone. */
function LeaveButton({ onLeave, leaveAs, phone }: { onLeave: () => void; leaveAs: 'end' | 'cancel'; phone: boolean }): JSX.Element {
  const word: string = leaveAs === 'cancel' ? 'Cancel' : 'End';
  return (
    <Button
      variant="destructive"
      size="sm"
      onClick={onLeave}
      data-testid={leaveAs === 'cancel' ? 'call-cancel' : 'call-leave'}
      aria-label={leaveAs === 'cancel' ? 'Cancel call' : 'End call'}
      className={cn('ml-1 shrink-0 rounded-full', phone ? 'h-[44px] w-[44px] px-0' : 'h-[36px] px-3')}
    >
      <PhoneOff className={cn('h-4 w-4', !phone && 'mr-1.5')} aria-hidden="true" />
      {!phone && word}
    </Button>
  );
}
