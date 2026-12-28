/**
 * A tab whose contacts the real registration service reads, from an agent that answers its three
 * list requests: until that first answer a chat claims nothing about the person in it
 * (lib/chat/transport/peer-status.ts), so a page with no agent never offers a connect request.
 */
import { useEffect } from 'react';
import { eventEmitter } from '@/lib/event-emitter';
import { websocketService } from '@/lib/websocket-service';
import { instanceManager } from '@/lib/multi-instance';
import { p2pRegistrationService } from '@/lib/p2p-registration-service';

const ME = 1n;

/**
 * `contacts`: who the agent lists, by CID. `whenAsked` holds its answer to that list, as a slow agent would.
 * @param {{ contacts?: Record<string, { username: string }>, whenAsked?: () => Promise<void>, children: import('react').ReactNode }} props
 */
export function ContactsRead({ contacts = {}, whenAsked = async () => {}, children }) {
  useEffect(() => {
    const sent = websocketService.sendMessage;
    websocketService.sendMessage = async (request) => {
      const idOf = (kind) => /** @type {{ request_id: string } | undefined} */ (request[kind])?.request_id;
      const answer = (message) => setTimeout(() => eventEmitter.emit('websocket-message', message), 0);
      const sessions = idOf('GetSessions');
      const everyone = idOf('ListAllPeers');
      const registered = idOf('ListRegisteredPeers');
      if (sessions) answer({ GetSessionsResponse: { cid: 0n, request_id: sessions, sessions: [{ cid: ME, username: 'me', peer_connections: {} }], signed_out: [] } });
      else if (everyone) answer({ ListAllPeersResponse: { cid: ME, request_id: everyone, peer_information: new Map() } });
      else if (registered) void whenAsked().then(() => answer({ ListRegisteredPeersResponse: { cid: ME, request_id: registered, peers: contacts } }));
      else await sent.call(websocketService, request);
    };
    instanceManager.setCid(ME);
    p2pRegistrationService.start().catch((error) => console.error('the contacts could not be read', error));
    return () => { p2pRegistrationService.stop(); instanceManager.setCid(null); websocketService.sendMessage = sent; };
  }, [contacts, whenAsked]);
  return children;
}
