/**
 * Whether each in-call control acts on anything, and why not. Moved out of CallStage with the
 * controls themselves: the header draws them now, and the stage is media only.
 */
import { useMemo } from 'react';
import { stillInCall } from '@/lib/call/participant-presence';
import { canShareScreen } from '@/lib/call/screen-capability';
import type { CallParticipant, CallState } from '@/lib/call/call-state';
import { cameraControlUsable, mediaControlsUsable, type ControlAvailability } from './call-control-availability';
import { useStageShare } from './use-stage-share';
import { useRosterName } from './use-roster-name';

export interface CallControlState {
  mic: ControlAvailability;
  camera: ControlAvailability;
  share: ControlAvailability;
}

export interface CallMediaInputs {
  localStream: MediaStream | null;
  remoteScreenStreams: Map<bigint, MediaStream>;
  screenStream: MediaStream | null;
}

export function useCallControlState(call: CallState, { localStream, remoteScreenStreams, screenStream }: CallMediaInputs): CallControlState {
  const visible: CallParticipant[] = useMemo(() => [...call.participants.values()].filter(stillInCall), [call.participants]);
  const controls: ControlAvailability = mediaControlsUsable(call.status);
  const { share, someoneElseIsSharing } = useStageShare({ visible, remoteScreenStreams, screenStream, selfSharing: call.selfMedia.screen, selfUsername: 'You' });
  // The share's name was frozen with the participant's; see use-roster-name.
  const sharerName: string = useRosterName(share?.cid ?? null, share?.name ?? '');
  // Asked here rather than carried through the context: the provider is mounted app-wide, so a
  // capability probe in it puts getDisplayMedia and the WebCodecs feature test on the landing
  // page's critical path. This hook is only ever in a call.
  const browserShares: boolean = canShareScreen();
  // A share of this tab's own must always be stoppable, including on a call that just failed
  // underneath it -- otherwise the screen stays captured with no control that takes it back.
  const shareUsable: boolean = (controls.usable || call.selfMedia.screen) && browserShares && !someoneElseIsSharing;
  const shareReason: string | undefined = someoneElseIsSharing && share
    ? `${sharerName} is sharing. One screen at a time.`
    : !browserShares ? 'This browser cannot share a screen' : controls.reason;
  return {
    mic: controls,
    camera: cameraControlUsable(call.status, localStream),
    share: shareUsable ? { usable: true } : { usable: false, reason: shareReason },
  };
}
