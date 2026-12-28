/**
 * The conversation header while a call is on: the header IS the call ("collapsed" mode).
 *
 * It keeps the header's height and the avatar and name where they were, so starting, joining or
 * ending a call changes the header's contents and nothing else on the page moves. It is the one
 * control surface in both modes: the stage below, shown only for video, a shared screen or a
 * failure, is media only. It also carries the incoming ring when the caller's chat is open (the
 * app-wide card stands down for that case; see RingingCall).
 */
import '@/styles/call-strip.css';
import { lazy, Suspense, useEffect, useId, useRef, useState, type LazyExoticComponent, type ReactNode, type RefObject } from 'react';
import { Activity, Maximize2, Phone, PhoneOff, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { useNarrowerThan } from '@/hooks/use-narrower-than';
import { useCall } from '@/lib/call/call-context';
import { callPhase, hasVisualMedia, inCallCount, mutedNote, type CallPhase } from '@/lib/call/call-layout-mode';
import type { CallParticipant, CallState } from '@/lib/call/call-state';
import { hasAnswered, stillInCall } from '@/lib/call/participant-presence';
import type { ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import type { CallMediaKinds } from '@/types/p2p-commands';
import { cn } from '@/lib/utils';
import { registerCallStage } from './call-stage-presence';
import { useStatusSince } from './use-status-since';
import { useCallControlState, type CallControlState } from './use-call-control-state';
import { useVideoHiddenByChoice, videoHiddenFor } from './use-call-layout';
import { CallEndsNotice } from './CallEndsNotice';
import { ChosenRouteLine } from '@/components/network-path/ChosenRouteLine';
import type { ChosenRouteView } from '@/components/network-path/use-chosen-route';
import { CallControls } from './CallControls';
import { CallStripStatus } from './CallStripStatus';
import { CallMoreTray } from './CallMoreTray';
import type { CallHealthSectionProps } from './CallHealthSection';
import { CallAvatarStack, CallFace, CallParticipantsTray } from './CallAvatarStack';
import { CallOutputMenu, outputControlOffered } from './CallOutputControl';
import { VideoSettingsModal } from './VideoSettingsModal';

/** Loaded once a call is live: the app's first screen never pays for the health readout. */
/**
 * The narrowest strip that holds the desktop row: its controls (about 380px), the identity with the
 * status line's state, clock and path chip (about 220px), and the strip's padding and gaps. Narrower
 * -- a conversation beside the sidebar at a tablet's width -- takes the phone's arrangement, whose
 * other controls wait behind More, instead of drawing the path chip under Call health.
 */
const DESKTOP_ROW_MIN_PX: number = 700;

const CallHealthSection: LazyExoticComponent<(props: CallHealthSectionProps) => JSX.Element> = lazy(() => import('./CallHealthSection').then((m) => ({ default: m.CallHealthSection })));

export interface CallHeaderStripProps {
  /** The call this conversation owns; the caller has already scoped it. */
  call: CallState;
  /** The peer's name for a 1:1 call, the room's for a group. */
  title: string;
  /** Direct or Relayed for a 1:1 call (the chat header's own label); null where unknown or a group. */
  path: ChatPathLabel | null;
  /** The route the person chose for a 1:1 call's media; null under automatic, absent for a group. */
  chosenRoute?: ChosenRouteView | null;
  /** Drawn before the identity, e.g. a phone's back button. */
  leading?: ReactNode;
  /** The conversation's own menu, after a divider; a desktop only (a phone keeps three targets). */
  trailing?: ReactNode;
  /** The conversation's settings from the phone's tray; absent where there are none. */
  onOpenSettings?: () => void;
  /** Opens the network path dialog from a 1:1 call's path; absent where it is not wired up. */
  onOpenPath?: () => void;
}

export function CallHeaderStrip({ call, title, path, chosenRoute = null, leading, trailing, onOpenSettings, onOpenPath }: CallHeaderStripProps): JSX.Element {
  const { qualities, localStream, remoteScreenStreams, screenStream, toggleMic, toggleCamera, toggleScreenShare, leave, accept, decline, videoQuality, setVideoQuality } = useCall();
  const stage: RefObject<HTMLElement> = useRef<HTMLElement>(null);
  // The phone's arrangement: on a phone, or wherever this strip is too narrow for the desktop row.
  const narrowStrip: boolean = useNarrowerThan(stage, DESKTOP_ROW_MIN_PX);
  const phoneWindow: boolean = useIsMobile();
  const phone: boolean = phoneWindow || narrowStrip;
  const trayId: string = useId();
  const [trayOpen, setTrayOpen] = useState<boolean>(false);
  const [peopleOpen, setPeopleOpen] = useState<boolean>(false);
  const [qualityOpen, setQualityOpen] = useState<boolean>(false);
  const [healthOpen, setHealthOpen] = useState<boolean>(false);
  // Tells the navigated-away strip to stand down: the call's own surface is on screen.
  useEffect(() => registerCallStage(), []);
  const statusSince: number = useStatusSince(call.status);
  const controls: CallControlState = useCallControlState(call, { localStream, remoteScreenStreams, screenStream });
  const hiddenByChoice: boolean = useVideoHiddenByChoice(call.callId);

  const phase: CallPhase = callPhase(call, qualities);
  const group: boolean = call.home.kind !== 'direct';
  const others: CallParticipant[] = [...call.participants.values()].filter(stillInCall);
  const peer: CallParticipant | undefined = others[0];
  const live: boolean = phase === 'active' || phase === 'connecting' || phase === 'reconnecting';
  const peerMuted: boolean = !group && peer !== undefined && hasAnswered(peer) && !peer.media.audio;
  const muted: string | null = live ? mutedNote(!call.selfMedia.audio, peerMuted ? title : null) : null;
  const ringing: boolean = phase === 'ringing' || phase === 'incoming';

  return (
    <section ref={stage} data-testid="call-stage" aria-label={`Call with ${title}`} data-phase={phase} data-status-since={statusSince} className="bg-background">
      <div data-testid={phase === 'incoming' ? 'incoming-call-card' : undefined}
        className={cn('call-live relative z-[1] flex min-h-[63px] items-center justify-between gap-2 border-b border-border/80 p-[14px] max-md:min-h-0 max-md:py-[9px] max-md:pl-3 max-md:pr-[10px]', phase === 'reconnecting' && 'call-live-warn')}>
        <div className="flex min-w-0 flex-1 items-center gap-3 max-md:gap-2">
          {leading}
          {group ? (
            <CallAvatarStack people={others} open={peopleOpen} onToggle={(): void => setPeopleOpen(!peopleOpen)} trayId={`${trayId}-people`} />
          ) : (
            <CallFace username={peer?.username ?? title} name={title} speaking={peer?.speaking ?? false} muted={peerMuted} ringing={ringing} dim={phase === 'reconnecting'} size="header" />
          )}
          {/* A size container: the status line's path chip stands aside when the column cannot hold it
              (CallStripStatus), instead of leaving the column and lying under the controls. */}
          <div className="flex min-w-0 flex-1 flex-col gap-[3px] [container-type:inline-size]">
            <h3 className="truncate text-[15px] font-semibold leading-tight text-foreground md:text-[16px]" data-testid="call-title">{title}</h3>
            <CallStripStatus phase={phase} title={title} group={group} count={inCallCount(call)} video={peer?.media.video ?? false} path={group ? null : path} muted={muted} phone={phone} onOpenPath={onOpenPath} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {hiddenByChoice && hasVisualMedia(call) && (
            <Button variant="secondary" size="sm" onClick={(): void => videoHiddenFor.set(null)} data-testid="call-expand"
              className={cn('rounded-full', phone ? 'h-[44px] w-[44px] px-0' : 'h-[36px]')} aria-label="Show video">
              <Maximize2 className={cn('h-4 w-4', !phone && 'mr-1.5')} aria-hidden="true" />{!phone && 'Show video'}
            </Button>
          )}
          {live && !phone && (
            <Button variant="ghost" size="icon" onClick={(): void => setHealthOpen(true)} data-testid="call-health-open" aria-label="Call health" className="h-[36px] w-[36px] rounded-full">
              <Activity className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
          {phase === 'incoming' && peer !== undefined ? (
            <IncomingActions title={title} media={peer.media} onAccept={(media: CallMediaKinds): void => void accept(media)} onDecline={(): void => void decline()} phone={phone} />
          ) : (
            <CallControls
              media={call.selfMedia}
              canToggleMic={controls.mic.usable}
              micBlockedReason={controls.mic.reason}
              canToggleVideo={controls.camera.usable}
              videoBlockedReason={controls.camera.reason}
              canShareScreen={controls.share.usable}
              shareBlockedReason={controls.share.reason}
              onToggleMic={(): void => void toggleMic()}
              onToggleCamera={(): void => void toggleCamera()}
              onToggleScreenShare={(): void => void toggleScreenShare()}
              onOpenVideoSettings={(): void => setQualityOpen(true)}
              onLeave={(): void => void leave()}
              leaveAs={phase === 'ringing' ? 'cancel' : 'end'}
              speaking={call.selfSpeaking}
              output={outputControlOffered() && live ? <CallOutputMenu /> : undefined}
              more={phone ? { open: trayOpen, onToggle: (): void => setTrayOpen(!trayOpen), trayId } : undefined}
            />
          )}
          {!phone && trailing !== undefined && (
            <>
              <span aria-hidden="true" className="mx-1 h-[22px] w-px bg-border" />
              {trailing}
            </>
          )}
        </div>
      </div>
      <CallEndsNotice />
      {live && chosenRoute !== null && <ChosenRouteLine route={chosenRoute.route} onBack={chosenRoute.back} className="border-b border-border bg-card px-4 py-[6px] max-md:px-3" />}
      {phone && trayOpen && phase !== 'incoming' && (
        <CallMoreTray id={trayId} media={call.selfMedia} camera={controls.camera} share={controls.share}
          onToggleCamera={(): void => void toggleCamera()} onToggleScreenShare={(): void => void toggleScreenShare()}
          onOpenVideoSettings={(): void => setQualityOpen(true)} onOpenSettings={onOpenSettings} path={group ? null : path} onOpenPath={onOpenPath} onOpenHealth={(): void => setHealthOpen(true)} onDone={(): void => setTrayOpen(false)} />
      )}
      {live && <Suspense fallback={null}><CallHealthSection call={call} live={live} open={healthOpen} onOpenChange={setHealthOpen} /></Suspense>}
      {group && peopleOpen && <CallParticipantsTray id={`${trayId}-people`} people={others} />}
      <VideoSettingsModal open={qualityOpen} onOpenChange={setQualityOpen} quality={videoQuality} onQualityChange={setVideoQuality} />
    </section>
  );
}

interface IncomingActionsProps {
  title: string;
  media: CallMediaKinds;
  onAccept: (media: CallMediaKinds) => void;
  onDecline: () => void;
  phone: boolean;
}

/**
 * Decline, then Accept: Decline is first in DOM order, as on the card, so a blind Tab-then-Enter
 * cannot answer by accident. Focus is not taken; the assertive announcement the card makes is kept.
 */
function IncomingActions({ title, media, onAccept, onDecline, phone }: IncomingActionsProps): JSX.Element {
  const kind: string = media.video ? 'video' : 'audio';
  const [said, setSaid] = useState<string>('');
  useEffect(() => {
    const id: number = window.setTimeout((): void => setSaid(`Incoming ${kind} call from ${title}. Press Tab to reach Decline and Accept.`), 100);
    return (): void => window.clearTimeout(id);
  }, [kind, title]);
  const pill: string = phone ? 'h-[44px] w-[44px] px-0 rounded-full' : 'h-[36px] rounded-full px-3';
  return (
    <div className="flex items-center gap-[6px]">
      <span aria-live="assertive" className="sr-only" data-testid="incoming-call-announcement">{said}</span>
      <Button variant="destructive" size="sm" onClick={onDecline} data-testid="incoming-call-decline" aria-label="Decline" className={pill}>
        <PhoneOff className={cn('h-4 w-4', !phone && 'mr-1.5')} aria-hidden="true" />{!phone && 'Decline'}
      </Button>
      {media.video && !phone && (
        <Button variant="secondary" size="sm" onClick={(): void => onAccept({ audio: true, video: false, screen: false })} data-testid="incoming-call-accept-audio" className={pill}>
          Audio only
        </Button>
      )}
      <Button size="sm" onClick={(): void => onAccept(media)} data-testid="incoming-call-accept" aria-label="Accept" className={pill}>
        {media.video ? <Video className={cn('h-4 w-4', !phone && 'mr-1.5')} aria-hidden="true" /> : <Phone className={cn('h-4 w-4', !phone && 'mr-1.5')} aria-hidden="true" />}
        {!phone && 'Accept'}
      </Button>
    </div>
  );
}
