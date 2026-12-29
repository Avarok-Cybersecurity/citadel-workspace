/**
 * Collapsed call mode: the direct chat's real header while it is the call, in each state of the
 * approved design, and the navigated-away strip. The call is the input; the components are the app's.
 */
import { lastResortAt } from '@/lib/pwa/last-resort-reload';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { P2PChatHeader } from '@/components/p2p/P2PChatHeader';
import { RoomCallStrip } from '@/components/call/RoomCallStrip';
import { CallDock } from '@/components/call/CallDock';
import { OngoingCallBar } from '@/components/call/OngoingCallBar';
import { CallContext } from '@/lib/call/call-context';
import { CallHealthDialog } from '@/components/call/CallHealthDialog';
import { healthHints, SILENT_MICROPHONE_TEXT } from '@/lib/call/call-health-hints';
import { CallHealthNotice } from '@/components/call/CallHealthNotice';
import { MicrophoneList } from '@/components/call/MicrophoneChooser';
import { useState } from 'react';
import { DIRECT, ONLINE, PEER, VERIFIED } from './chat-header-states.mjs';

const NOTHING = () => {};
const ASYNC_NOTHING = async () => {};
const AUDIO = { audio: true, video: false, screen: false };
const MUTED = { audio: false, video: false, screen: false };
/** @type {import('@/types/ice-servers').PeerPathReport} */
const RELAYED = { path: 'server_relay', upgrading: false };

/**
 * @param {bigint} cid @param {string} username @param {Partial<import('@/lib/call/call-state').CallParticipant>} [over]
 * @returns {import('@/lib/call/call-state').CallParticipant}
 */
const person = (cid, username, over = {}) => ({ cid, username, status: 'active', media: AUDIO, speaking: false, ...over });

/**
 * @param {Partial<import('@/lib/call/call-state').CallState>} over @param {import('@/lib/call/call-state').CallParticipant[]} [people]
 * @returns {import('@/lib/call/call-state').CallState}
 */
function call(over, people = [person(2n, 'alejandro', { speaking: true })]) {
  return { callId: 'c1', status: 'active', home: { kind: 'direct' }, outgoing: true, caller: null, selfMedia: AUDIO, selfSpeaking: false,
    participants: new Map(people.map((p) => [p.cid, p])), reason: null, ...over };
}

/**
 * @param {import('@/lib/call/call-state').CallState} live @param {Map<bigint, import('@/components/call/ParticipantTile').ConnectionQuality>} [qualities]
 * @returns {import('@/lib/call/call-context').CallContextValue}
 */
function context(live, qualities = new Map()) {
  return { call: live, localStream: null, remoteStreams: new Map(), remoteAudioStreams: new Map(), remoteScreenStreams: new Map(), screenStream: null,
    qualities, captureFailure: null, capability: { supported: true }, startCall: ASYNC_NOTHING, accept: ASYNC_NOTHING, decline: ASYNC_NOTHING,
    leave: ASYNC_NOTHING, toggleMic: ASYNC_NOTHING, toggleCamera: ASYNC_NOTHING, toggleScreenShare: ASYNC_NOTHING, annotate: NOTHING,
    videoQuality: 'auto', setVideoQuality: NOTHING, health: () => null };
}

/** Bubbles under the header, so the screenshot shows what the call does (and does not) push down. */
function Conversation() {
  return (
    <div className="flex flex-col gap-2 p-[14px]" data-testid="call-scenario-conversation">
      <p className="max-w-[76%] self-start rounded-2xl rounded-bl-sm bg-surface px-3 py-2 text-[13px] text-foreground">Loud and clear. Pulling up the draft now.</p>
      <p className="max-w-[76%] self-end rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-[13px] text-primary-foreground">Great — scroll to section three when you’re there.</p>
    </div>
  );
}

/** @param {{ live: import('@/lib/call/call-state').CallState | null, route?: import('@/types/ice-servers').PeerPathReport, qualities?: Map<bigint, import('@/components/call/ParticipantTile').ConnectionQuality>, below?: import('react').ReactNode, chosenRoute?: import('@/components/network-path/use-chosen-route').ChosenRouteView | null }} props */
function DirectChat({ live, route = DIRECT, qualities, below, chosenRoute = null }) {
  const value = context(live ?? call({ status: 'ended' }), qualities);
  return (
    <MemoryRouter>
      <TooltipProvider>
        <CallContext.Provider value={value}>
          <div className="min-h-screen bg-background" data-testid="call-scenario">
            <P2PChatHeader onBack={() => {}} peerName={PEER} peerUsername="alejandro" peerPresence={ONLINE} peerTyping={false}
              isConnected isRegistered paused={false} connectionRoute={route} supervisor={null} identity={{ view: VERIFIED, onAccept: ASYNC_NOTHING }}
              onSettingsClick={NOTHING} onOpenFiles={NOTHING} onShare={NOTHING} chosenRoute={chosenRoute}
              call={{ canCall: true, capability: { supported: true }, onStartCall: NOTHING }} liveCall={live} />
            {below}
            {live !== null && <CallDock call={live} />}
            <Conversation />
          </div>
        </CallContext.Provider>
      </TooltipProvider>
    </MemoryRouter>
  );
}

const GROUP = call({ home: { kind: 'group', roomId: 'launch' } }, [
  person(2n, 'backend', { speaking: true }), person(3n, 'qa'), person(4n, 'ops', { media: MUTED }), person(5n, 'support'), person(6n, 'infra'), person(7n, 'research'),
]);

function GroupChat() {
  return (
    <MemoryRouter>
      <TooltipProvider>
        <CallContext.Provider value={context(GROUP)}>
          <div className="min-h-screen bg-background" data-testid="call-scenario">
            <RoomCallStrip roomId="launch" roomName="Launch room" />
            <Conversation />
          </div>
        </CallContext.Provider>
      </TooltipProvider>
    </MemoryRouter>
  );
}

/** The call's chat is not on screen: the strip at the top of the content area, over another chat. */
function NavigatedAway() {
  return (
    <ConfirmDialogProvider>
      <MemoryRouter>
        <TooltipProvider>
          <CallContext.Provider value={context(call({}))}>
            <div className="flex min-h-screen flex-col bg-background" data-testid="call-scenario">
              <OngoingCallBar placement="page" />
              <P2PChatHeader onBack={null} peerName="Support queue" peerUsername="support" peerPresence={ONLINE} peerTyping={false}
                isConnected isRegistered paused={false} connectionRoute={DIRECT} supervisor={null} onSettingsClick={NOTHING} onOpenFiles={NOTHING} />
              <Conversation />
            </div>
          </CallContext.Provider>
        </TooltipProvider>
      </MemoryRouter>
    </ConfirmDialogProvider>
  );
}

/**
 * A 1:1 call with `peer` sharing a screen: a painted canvas stands in for the decoded share, since a
 * harness page has no peer. For the whole chat (scenarios.jsx 'call-share-chat').
 * @param {bigint} peer @param {string} username
 * @returns {import('@/lib/call/call-context').CallContextValue}
 */
export function sharingContext(peer, username) {
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 1080;
  const paint = canvas.getContext('2d');
  if (paint) { paint.fillStyle = '#2b6cb0'; paint.fillRect(0, 0, 1920, 1080); }
  const live = call({ status: 'active' }, [person(peer, username, { media: { audio: true, video: false, screen: true } })]);
  return { ...context(live), remoteScreenStreams: new Map([[peer, canvas.captureStream(5)]]) };
}

/** The health readout of a call whose sound leaves and does not arrive: the owner's reported case. */
function HealthDialog() {
  /** @type {import('@/lib/call/call-health').CallHealthReading} */
  const reading = {
    at: 2000, playback: new Map([[2n, 'playing']]), carrier: { leader: true, session: 1n }, videoCodec: 'av01.0.05M.08', audioRoute: 'track-transforms', microphone: null, micDelivery: null,
    snapshot: { micLevel: 0.31, micPeak: 0.42, micFormat: { sampleRate: 48000, channels: 1 }, micSilent: false, micNoSignal: false, audioEncodeErrors: 0, lastAudioEncodeError: null, peers: [{
      peer: 2n, sent: { audio: 50, video: 30 }, received: { audio: 50, video: 30 }, decodedAudio: 50, soundSilent: false, audioDecodeErrors: 0, lastAudioDecodeError: null,
      theyReceive: { audio: 0, video: 30 }, theySend: { audio: 50, video: 30 }, theirPlayback: 'playing',
      sendRefusals: 0, lastSendRefusal: null, sessionOpens: 1, lastSessionOpenAt: 1000, gaps: 0,
    }] },
  };
  const nameOf = () => 'alejandro';
  return <CallHealthDialog open onOpenChange={NOTHING} reading={reading} hints={healthHints(reading, nameOf, { peerMuted: () => false })} nameOf={nameOf} onFix={ASYNC_NOTHING} diagnostics={() => ''} />;
}

/** Devices as a laptop with a headset lists them; the call takes sound from the built-in one. */
const MICROPHONES = [
  { id: '', label: 'System default' },
  { id: 'built-in', label: 'MacBook Pro Microphone (Built-in)' },
  { id: 'headset', label: 'Jabra Evolve2 65 — a headset with a long product name' },
];

/**
 * The owner's case: this end's microphone delivers silence while the call is otherwise healthy. The
 * real header and notice over the conversation; the list is the app's, given fixed devices since a
 * harness page has none.
 */
function SilentMicrophone() {
  const [chosen, setChosen] = useState('built-in');
  /** @type {import('@/lib/call/call-health-hints').HealthHint[]} */
  const hints = [{ id: 'mic-silent', peer: null, remedy: 'choose-microphone', text: SILENT_MICROPHONE_TEXT }];
  return (
    <DirectChat live={call({})} below={
      <CallHealthNotice hints={hints} onFix={NOTHING} onDetails={NOTHING}
        renderChooser={() => <MicrophoneList inputs={MICROPHONES} chosen={chosen} onChoose={setChosen} said="" />} />
    } />
  );
}

const ENDS_AT = Date.now() + 42_000;
export const CALL_HEADER_SCENARIOS = {
  'call-silent-mic': () => <SilentMicrophone />,
  'call-silent-mic-none': () => <DirectChat live={call({})} below={<CallHealthNotice hints={[]} onFix={NOTHING} onDetails={NOTHING} renderChooser={() => <span />} />} />,
  'call-health-dialog': () => <HealthDialog />,
  'call-header-idle': () => <DirectChat live={null} />,
  'call-header-ringing': () => <DirectChat live={call({ status: 'ringing-out' }, [person(2n, 'alejandro', { status: 'invited' })])} />,
  'call-header-connecting': () => <DirectChat live={call({ status: 'connecting' }, [person(2n, 'alejandro', { status: 'connecting' })])} />,
  'call-header-connected': () => <DirectChat live={call({ selfSpeaking: false })} />,
  // The conversation's width beside the sidebar at a 768px window: a desktop header with little room.
  'call-header-connected-narrow': () => <div style={{ width: 504 }}><DirectChat live={call({ selfSpeaking: false })} /></div>,
  // Just wide enough for the desktop row and its path chip.
  'call-header-connected-720': () => <div style={{ width: 720 }}><DirectChat live={call({ selfSpeaking: false })} /></div>,
  'call-header-chosen-route': () => <DirectChat live={call({})} chosenRoute={{ route: { overridden: false }, back: NOTHING }} />,
  'call-header-chosen-route-lost': () => <DirectChat live={call({})} chosenRoute={{ route: { overridden: true }, back: NOTHING }} />,
  'call-header-muted': () => <DirectChat live={call({ selfMedia: MUTED })} />,
  'call-header-they-muted': () => <DirectChat live={call({}, [person(2n, 'alejandro', { media: MUTED })])} />,
  'call-header-reconnecting': () => <DirectChat live={call({})} route={RELAYED} qualities={new Map([[2n, 'lost']])} />,
  'call-header-incoming': () => <DirectChat live={call({ status: 'ringing-in', outgoing: false, caller: 2n }, [person(2n, 'alejandro', { status: 'invited' })])} />,
  'call-header-group': () => <GroupChat />,
  'call-away-strip': () => <NavigatedAway />,
  // A reload the page cannot do without waits for the call (last-resort-reload.ts).
  'call-ends-header': () => { lastResortAt.set(ENDS_AT); return <DirectChat live={call({})} />; },
  'call-ends-strip': () => { lastResortAt.set(ENDS_AT); return <NavigatedAway />; },
};
