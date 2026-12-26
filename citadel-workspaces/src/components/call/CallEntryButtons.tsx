import { Button } from '@/components/ui/button';
import { Phone, Video } from 'lucide-react';
import { DisabledWithTooltip } from '@/components/ui/DisabledWithTooltip';

interface CallEntryButtonsProps {
  /** Who is being called, for the accessible names. */
  targetName: string;
  /** False when there is no peer connection to place a call over. */
  canCall: boolean;
  /** False when this browser cannot do calls at all; carries the reason. */
  capability: { supported: boolean; reason?: string };
  onStartCall: (video: boolean) => void;
  /**
   * Whether the video button is here. A phone's chat header has room for one call button; its
   * video call is a row in the header's More menu (ChatHeaderActions), which reads the same reason.
   */
  video: boolean;
}

/** Why a call cannot be placed right now, or null when it can. */
export function callUnavailableReason(targetName: string, canCall: boolean, capability: { supported: boolean; reason?: string }): string | null {
  if (!capability.supported) return capability.reason ?? 'Calls are not supported in this browser.';
  return canCall ? null : `${targetName} is not connected right now.`;
}

/**
 * The audio and video buttons on a conversation header.
 *
 * Always rendered, never hidden. A control that disappears when unavailable
 * teaches the user the feature does not exist; one that is present and explains
 * itself teaches them what to fix. That is the whole reason the disabled state
 * carries a reason rather than just being greyed out.
 *
 * Not drawn during a call: the header is the call then (CallHeaderStrip), with its own End, and
 * offering "call" during a call is how people start a second one by accident.
 */
export function CallEntryButtons({
  targetName,
  canCall,
  capability,
  onStartCall,
  video,
}: CallEntryButtonsProps): JSX.Element {
  const reason: string | null = callUnavailableReason(targetName, canCall, capability);

  if (reason) {
    return (
      <div className="flex items-center gap-1" data-testid="call-unavailable">
        <DisabledWithTooltip disabled tooltip={reason}>
          <Button variant="ghost" size="icon" disabled aria-label={`Call ${targetName}`}>
            <Phone className="h-5 w-5" aria-hidden="true" />
          </Button>
        </DisabledWithTooltip>
        {video && (
          <DisabledWithTooltip disabled tooltip={reason}>
            <Button variant="ghost" size="icon" disabled aria-label={`Video call ${targetName}`}>
              <Video className="h-5 w-5" aria-hidden="true" />
            </Button>
          </DisabledWithTooltip>
        )}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        onClick={() => onStartCall(false)}
        aria-label={`Start audio call with ${targetName}`}
        title={`Start audio call with ${targetName}`}
        data-testid="call-start-audio"
        className="text-muted-foreground hover:bg-surface hover:text-foreground"
      >
        <Phone className="h-5 w-5" aria-hidden="true" />
      </Button>
      {video && <Button
        variant="ghost"
        size="icon"
        onClick={() => onStartCall(true)}
        aria-label={`Start video call with ${targetName}`}
        title={`Start video call with ${targetName}`}
        data-testid="call-start-video"
        className="text-muted-foreground hover:bg-surface hover:text-foreground"
      >
        <Video className="h-5 w-5" aria-hidden="true" />
      </Button>}
    </div>
  );
}
