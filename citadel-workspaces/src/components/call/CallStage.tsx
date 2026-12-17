import { stillInCall } from '@/lib/call/participant-presence';
import { useMemo } from 'react';
import { Minimize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ParticipantTile, type ConnectionQuality } from './ParticipantTile';
import type { CallParticipant, CallState } from '@/lib/call/call-state';
import { ScreenShareView } from './ScreenShareView';
import { useAnnotations } from './use-annotations';
import { useStageShare } from './use-stage-share';
import { useRosterName } from './use-roster-name';
import { ErrorPanel, FailureDetail, stageLabel } from './CallStagePanels';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { failedCallTitle } from '@/lib/call/call-failure-detail';

interface CallStageProps {
  call: CallState;
  selfUsername: string;
  localStream: MediaStream | null;
  remoteStreams: Map<bigint, MediaStream>;
  /** Shared screens by sharer CID; a peer can be in here and in remoteStreams. */
  remoteScreenStreams?: Map<bigint, MediaStream>;
  /** This tab's own share, so the sharer sees what everyone else sees. */
  screenStream?: MediaStream | null;
  /** Sends one drawn point to the other participants. */
  onAnnotate?: (stroke: { strokeId: string; point: { x: number; y: number } }) => void;
  qualities?: Map<bigint, ConnectionQuality>;
  /** Places the failed call again; absent when it knows nobody to call. */
  onCallAgain?: () => Promise<void>;
  /** Hides the video by choice and returns the call to its header; absent hides the control. */
  onCollapse?: () => void;
}

/**
 * The call's media, below the conversation header that holds its controls (CallHeaderStrip).
 *
 * Shown only when there is something to look at -- a camera, a shared screen -- or a failure to
 * explain; an audio call is its header alone. Media only: the mic, the camera and End live in the
 * header in both modes, so there is exactly one of each on screen. Docked above the messages
 * rather than a route or a modal, so the conversation stays usable during a call.
 */
export function CallStage({
  call,
  selfUsername,
  localStream,
  remoteStreams,
  remoteScreenStreams,
  screenStream,
  qualities,
  onAnnotate,
  onCallAgain,
  onCollapse,
}: CallStageProps): JSX.Element {
  const visible: CallParticipant[] = useMemo(
    () => [...call.participants.values()].filter(stillInCall),
    [call.participants],
  );

  const anyVideo: boolean = call.selfMedia.video || visible.some((p): boolean => p.media.video);
  const tileCount: number = visible.length + 1;

  const { share } = useStageShare({
    visible,
    remoteScreenStreams,
    screenStream,
    selfSharing: call.selfMedia.screen,
    selfUsername,
  });

  // The share's name was frozen with the participant's; see use-roster-name.
  const sharerName: string = useRosterName(share?.cid ?? null, share?.name ?? '');

  // A failure names the person only where there is one: a 1:1 call.
  const only: CallParticipant | undefined = call.participants.size === 1 ? [...call.participants.values()][0] : undefined;
  const onlyName: string | null = useRosterName(only?.cid ?? null, only?.username ?? '') || null;

  const { strokes, beginStroke, addPoint, endStroke } = useAnnotations({
    callId: share ? call.callId : null,
    author: selfUsername,
    send: onAnnotate,
  });

  return (
    <section
      data-testid="call-media"
      aria-label={stageLabel(call, visible.length)}
      className="relative m-3 rounded-lg border border-border bg-card p-3 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2 motion-safe:duration-200"
    >
      {call.status === 'failed' ? (
        onCallAgain === undefined ? (
          <ErrorPanel title={failedCallTitle(call.reason)} detail={call.reason ?? 'Something went wrong setting up the call.'} peerName={onlyName} />
        ) : (
          <RecoveryNotice
            recovery={recovery('call.failed', { retry: onCallAgain })}
            title={failedCallTitle(call.reason)}
            message={<FailureDetail detail={call.reason ?? 'Something went wrong setting up the call.'} peerName={onlyName} />}
          />
        )
      ) : (
        <>
          {/* In flow, above the tiles: floating over them covered a person's picture. */}
          {onCollapse && (
            <div className="mb-2 flex justify-end">
              <Button variant="ghost" size="sm" onClick={onCollapse} data-testid="call-collapse"
                className="h-[32px] gap-1.5 rounded-full px-3 text-xs max-md:h-[44px]">
                <Minimize2 className="h-4 w-4" aria-hidden="true" />
                Hide video
              </Button>
            </div>
          )}
          {share && (
            <ScreenShareView
              stream={share.stream}
              sharerName={sharerName}
              isSelf={share.isSelf}
              strokes={strokes}
              onPoint={addPoint}
              onStrokeStart={beginStroke}
              onStrokeEnd={endStroke}
            />
          )}

          <div
          className={cn(
            'grid gap-2',
            // A screen on the stage takes the room's attention; the faces
            // become a strip beside it rather than competing for the same
            // space. Four across at most, because a fifth 60px face says
            // nothing that the name under it does not.
            share && 'grid-cols-3 sm:grid-cols-4 [&>*]:aspect-video',
            !share && !anyVideo && 'grid-cols-1',
            !share && anyVideo && tileCount <= 2 && 'grid-cols-1 sm:grid-cols-2',
            !share && anyVideo && tileCount > 2 && 'grid-cols-2',
          )}
          data-testid="call-participants"
        >
          {visible.map((participant) => (
            <ParticipantTile
              key={participant.cid.toString()}
              participant={participant}
              stream={remoteStreams.get(participant.cid) ?? null}
              isSelf={false}
              quality={qualities?.get(participant.cid) ?? 'good'}
            />
          ))}
          <ParticipantTile
            participant={{
              cid: -1n,
              username: selfUsername,
              status: 'active',
              media: call.selfMedia,
              speaking: call.selfSpeaking,
            }}
            stream={localStream}
            isSelf
          />
          </div>
        </>
      )}
    </section>
  );
}
