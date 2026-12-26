/**
 * What sits below a conversation's header during a call: the notices the call owes (sound held
 * back until a tap, who could not join) and, only when there is something to look at or a failure
 * to explain, the media stage. An audio call shows nothing here; its header is the call.
 */
import { useSyncExternalStore } from 'react';
import { useCall } from '@/lib/call/call-context';
import type { CallState } from '@/lib/call/call-state';
import { soundAwaitsTap } from './call-stage-presence';
import { TapToHearBanner } from './CallStagePanels';
import { CouldNotJoin } from './CouldNotJoin';
import { CallStage } from './CallStage';
import { useCallLayout, type CallLayout } from './use-call-layout';

export function CallDock({ call, onCallAgain }: { call: CallState; onCallAgain?: () => Promise<void> }): JSX.Element {
  const { localStream, remoteStreams, remoteScreenStreams, screenStream, qualities, annotate } = useCall();
  const layout: CallLayout = useCallLayout(call);
  const silent: boolean = useSyncExternalStore(soundAwaitsTap.subscribe, soundAwaitsTap.get);
  const joined: boolean = call.status !== 'ringing-in' && call.status !== 'failed';
  return (
    // Bounded, and scrolled inside: a shared screen at full width is taller than a laptop's chat,
    // and an unbounded dock in the chat's column pushed the messages and the composer off screen.
    <div data-testid="call-dock" data-layout={layout.mode} className="max-h-[45dvh] shrink-0 overflow-y-auto max-md:max-h-[40dvh]">
      {joined && (silent || [...call.participants.values()].some((p) => p.refusal !== undefined)) && (
        <div className="px-3 pt-2">
          {silent && <TapToHearBanner />}
          <CouldNotJoin participants={[...call.participants.values()]} />
        </div>
      )}
      {layout.stage && (
        <CallStage
          call={call}
          selfUsername="You"
          localStream={localStream}
          remoteStreams={remoteStreams}
          remoteScreenStreams={remoteScreenStreams}
          screenStream={screenStream}
          qualities={qualities}
          onAnnotate={annotate}
          onCallAgain={onCallAgain}
          onCollapse={call.status === 'failed' ? undefined : layout.collapse}
        />
      )}
    </div>
  );
}
