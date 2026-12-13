/**
 * The direct chat header's status line in every state of the approved design (chat-header-states):
 * presence, route, the one security chip and the typing pill. The real header over fixed inputs.
 */
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { P2PChatHeader } from '@/components/p2p/P2PChatHeader';
import { CHAT_HEADER_STATES, DIRECT, ONLINE, PEER, VERIFIED } from './chat-header-states.mjs';

/**
 * @typedef {{ name?: string, presence?: import('@/lib/p2p').PeerPresence, connected?: boolean, paused?: boolean,
 *   route?: import('@/types/ice-servers').PeerPathReport | null, supervisor?: import('@/types/agent-supervisor').SupervisorPhase | null,
 *   view?: import('@/lib/peer-identity/wire').PeerIdentityView, typing?: boolean }} HeaderProps
 */

/** @param {HeaderProps} props */
function Header({ name = PEER, presence = ONLINE, connected = true, paused = false, route = DIRECT, supervisor = null, view = VERIFIED, typing = false }) {
  return (
    <MemoryRouter>
      <TooltipProvider>
        <P2PChatHeader onBack={() => {}}
          peerName={name} peerUsername="alejandro" peerPresence={presence} peerTyping={typing}
          isConnected={connected} isRegistered paused={paused} connectionRoute={route} supervisor={supervisor}
          identity={{ view, onAccept: async () => {} }}
          onSettingsClick={() => {}} onOpenFiles={() => {}} onShare={() => {}}
          call={{ canCall: true, inCall: false, capability: { supported: true }, onStartCall: () => {}, onLeave: () => {} }}
        />
      </TooltipProvider>
    </MemoryRouter>
  );
}

export const CHAT_HEADER_SCENARIOS = Object.fromEntries(
  Object.entries(CHAT_HEADER_STATES).map(([name, [props]]) => [name, () => <Header {...(/** @type {HeaderProps} */ (props))} />]),
);
