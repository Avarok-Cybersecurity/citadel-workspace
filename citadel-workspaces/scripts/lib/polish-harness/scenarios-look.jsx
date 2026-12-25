/**
 * The look's own surfaces, for the captures and the geometry walker: the theme manager as Settings
 * mounts it, with the provider that tells it light from dark, and a ringing call over a chat.
 * Real components, typed-in input; nothing replaced.
 */
import { ThemeProvider } from 'next-themes';
import { LookSync } from '@/components/theme/LookSync';
import { LookManager } from '@/components/theme/manager/LookManager';
import { WorkspaceLookControls } from '@/components/theme/manager/WorkspaceLookControls';
import { useEffect, useState } from 'react';
import { IncomingCallCard } from '@/components/call/IncomingCallCard';
import { CallHeaderStrip } from '@/components/call/CallHeaderStrip';
import { CallDock } from '@/components/call/CallDock';
import { CallContext } from '@/lib/call/call-context';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { AppLayout } from '@/components/layout/AppLayout';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { NodeChatPane } from './scenarios-node-chat.jsx';
import { workspaceState } from './workspace-state';

const NOTHING = () => {};
const mode = () => (new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light');

function Manager({ canEdit }) {
  return (
    <ThemeProvider attribute="class" forcedTheme={mode()} storageKey="polish:theme">
      <LookSync />
      <main className="mx-auto max-w-[720px] space-y-5 bg-background p-[16px]" data-testid="look-scenario">
        <LookManager />
        <WorkspaceLookControls canEdit={canEdit} workspaceId="w" />
      </main>
    </ThemeProvider>
  );
}

function RingingCall() {
  return (
    <div style={{ height: '100vh' }} className="bg-background">
      <NodeChatPane />
      <IncomingCallCard callerName="Ada Lovelace" callerUsername="ada" media={{ audio: true, video: true, screen: false }} roomName="Engine room" onAccept={NOTHING} onDecline={NOTHING} />
    </div>
  );
}

const STATE = workspaceState({
  members: { me: { id: 'me', username: 'me', displayName: 'Me', isOnline: true, banned: false, createdAt: 0, updatedAt: 0 } },
  currentUser: { id: 'me', username: 'me', name: 'Me' },
  workspace: { id: 'w', name: 'Stealth Inference Research', metadata: new Uint8Array(), acceptedDomains: [] },
});
const ROSTER = { members: [], isLoadingMembers: false, membersUnavailable: false, membersHidden: false, reloadMembers: NOTHING };

/** A space's page as the app draws it: the shell, the page layout with its header bar, and the chat filling the rest. */
export function SpacePage({ children = <div className="h-full min-h-0"><NodeChatPane /></div> }) {
  return (
    <MemoryRouter initialEntries={['/workspace']}>
      <WorkspaceProvider state={STATE}>
        <PermissionsProvider>
          <ConfirmDialogProvider>
            <TooltipProvider>
              <AppLayout>
                <OfficeLayout title="Engine room" nodeId={null} roster={ROSTER} isEditing={false} onEditToggle={NOTHING} canEdit>
                  {children}
                </OfficeLayout>
              </AppLayout>
            </TooltipProvider>
          </ConfirmDialogProvider>
        </PermissionsProvider>
      </WorkspaceProvider>
    </MemoryRouter>
  );
}

/** A camera pointed at something bright: the hardest thing a call's controls and name plates sit over. */
function brightStream(top, bottom) {
  const canvas = document.createElement('canvas');
  canvas.width = 640; canvas.height = 360;
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('the harness page has no 2d canvas to paint a camera on');
  const paint = () => {
    const fill = ctx.createLinearGradient(0, 0, 0, 360);
    fill.addColorStop(0, top); fill.addColorStop(1, bottom);
    ctx.fillStyle = fill; ctx.fillRect(0, 0, 640, 360);
  };
  paint();
  const timer = setInterval(paint, 200);
  return { stream: canvas.captureStream(5), stop: () => clearInterval(timer) };
}

const VIDEO = { audio: true, video: true, screen: false };
/** @type {import('@/lib/call/call-state').CallParticipant} */
const ADA = { cid: 2n, username: 'ada', status: 'active', media: VIDEO, speaking: true };
/** Muted, on a poor connection: the two badges a tile draws over its picture. @type {import('@/lib/call/call-state').CallParticipant} */
const GRACE = { cid: 3n, username: 'grace', status: 'active', media: { audio: false, video: true, screen: false }, speaking: false };
/** @type {import('@/lib/call/call-state').CallState} */
const CALL = {
  callId: 'c1', status: 'active', home: { kind: 'group', roomId: 'engine-room' }, outgoing: true, caller: null, selfMedia: VIDEO, selfSpeaking: false, reason: null,
  participants: new Map([[2n, ADA], [3n, GRACE]]),
};
/** @type {Map<bigint, import('@/components/call/ParticipantTile').ConnectionQuality>} */
const QUALITIES = new Map([[3n, 'poor']]);
/** The same call with ada showing her screen. @type {import('@/lib/call/call-state').CallState} */
const SHARED_CALL = { ...CALL, participants: new Map([[2n, { ...ADA, media: { ...VIDEO, screen: true } }], [3n, GRACE]]) };

/** @typedef {{ local: MediaStream, remote: Map<bigint, MediaStream>, screen: MediaStream }} CallStreams */
/** @returns {CallStreams | null} */
const noStreamsYet = () => null;

/**
 * A call in progress, docked above its conversation, every camera on something bright.
 *
 * A browser will not start a video that has sound until the person has touched the page, and no one
 * touches a harness page, so the remote tiles would stay blank. The feeds here carry no sound; each
 * video is muted and started by hand, which changes nothing a tile draws.
 */
/** grace's video paused for her link: her tile says so where the picture was. @type {import('@/lib/call/call-state').CallState} */
const PAUSED_CALL = { ...CALL, participants: new Map([[2n, ADA], [3n, { ...GRACE, media: { ...GRACE.media, pausedForLink: true } }]]) };

const ASYNC_NOTHING = async () => {};

/**
 * The call as the app draws it: its header (the one control surface) and, below, the media stage.
 * @param {{ live: import('@/lib/call/call-state').CallState, streams: CallStreams, sharing: boolean }} props
 */
function CallSurface({ live, streams, sharing }) {
  /** @type {import('@/lib/call/call-context').CallContextValue} */
  const value = { call: live, localStream: streams.local, remoteStreams: streams.remote, remoteAudioStreams: new Map(),
    remoteScreenStreams: sharing ? new Map([[2n, streams.screen]]) : new Map(), screenStream: null, qualities: QUALITIES, captureFailure: null,
    capability: { supported: true }, startCall: ASYNC_NOTHING, accept: ASYNC_NOTHING, decline: ASYNC_NOTHING, leave: ASYNC_NOTHING,
    toggleMic: ASYNC_NOTHING, toggleCamera: ASYNC_NOTHING, toggleScreenShare: ASYNC_NOTHING, annotate: NOTHING, videoQuality: 'auto', setVideoQuality: NOTHING, health: () => null };
  return (
    <CallContext.Provider value={value}>
      <CallHeaderStrip call={live} title="Engine room" path={null} />
      <CallDock call={live} />
    </CallContext.Provider>
  );
}

/** @param {{ sharing: boolean, pausedForLink?: boolean, children?: import('react').ReactNode }} props */
export function CallInProgress({ sharing, pausedForLink = false, children = null }) {
  const [streams, setStreams] = useState(noStreamsYet);
  useEffect(() => {
    const mine = brightStream('#ffffff', '#f4f4f4');
    const ada = brightStream('#ffffff', '#ffe9a8');
    const grace = brightStream('#eaf6ff', '#ffffff');
    const screen = brightStream('#ffffff', '#ffffff');
    setStreams({ local: mine.stream, remote: new Map([[2n, ada.stream], [3n, grace.stream]]), screen: screen.stream });
    return () => { mine.stop(); ada.stop(); grace.stop(); screen.stop(); };
  }, []);
  useEffect(() => {
    if (streams === null) return undefined;
    const start = () => { for (const video of document.querySelectorAll('[data-testid="call-scenario"] video')) { if (!(video instanceof HTMLVideoElement)) continue; video.muted = true; void video.play().catch(NOTHING); } };
    start();
    const timer = setInterval(start, 300);
    return () => clearInterval(timer);
  }, [streams]);
  return (
    // The page scrolls: a stage of three tiles and a whole conversation are taller than a window, and
    // squeezing the conversation into what is left would clip it, which is this scenario's doing, not the app's.
    <div className="bg-background" data-testid="call-scenario">
      {streams !== null && (
        <CallSurface live={sharing ? SHARED_CALL : pausedForLink ? PAUSED_CALL : CALL} streams={streams} sharing={sharing} />
      )}
      {streams !== null && children}
      <div style={{ height: '100vh' }}><NodeChatPane /></div>
    </div>
  );
}

/** A floating card with no scrim under it, over the brightest thing a page can hold: a white picture. */
function CallOverWhite() {
  return (
    <div style={{ height: '100vh', background: '#ffffff' }} data-testid="white-backdrop">
      <IncomingCallCard callerName="Ada Lovelace" callerUsername="ada" media={{ audio: true, video: true, screen: false }} roomName="Engine room" onAccept={NOTHING} onDecline={NOTHING} />
    </div>
  );
}

/** The same card over the sharpest thing a backdrop can hold: if the blur is painted, no stripe survives inside it. */
function CallOverStripes() {
  return (
    <div style={{ height: '100vh', background: 'repeating-linear-gradient(90deg, #000000 0 4px, #ffffff 4px 8px)' }} data-testid="striped-backdrop">
      <IncomingCallCard callerName="Ada Lovelace" callerUsername="ada" media={{ audio: true, video: true, screen: false }} roomName="Engine room" onAccept={NOTHING} onDecline={NOTHING} />
    </div>
  );
}

export const LOOK_SCENARIOS = {
  'call-over-stripes': () => <CallOverStripes />,
  'call-over-white': () => <CallOverWhite />,
  'call-in-progress': () => <CallInProgress sharing={false} />,
  'call-screen-share': () => <CallInProgress sharing />,
  'app-space-page': () => <SpacePage />,
  'look-manager': () => <Manager canEdit />,
  'look-manager-member': () => <Manager canEdit={false} />,
  'call-incoming': () => <RingingCall />,
};
