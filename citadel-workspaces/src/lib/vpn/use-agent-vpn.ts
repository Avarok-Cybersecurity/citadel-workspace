/**
 * The agent's VPN support from its greeting (09 §9.3), for whether Settings has a VPN section:
 * null until the agent has said, and null from one built without VPN. Asked again whenever the
 * agent socket comes back, since the next agent may be a different build. Nothing is asked in a
 * build with the VPN flag off.
 */
import { useEffect, useState } from 'react';
import type { VpnSupport } from 'citadel-internal-service-wasm-client';
import { agentCapabilities, type AgentOffers } from '@/lib/agent-conversations/capabilities';
import { eventEmitter } from '@/lib/event-emitter';

export function useAgentVpn(): VpnSupport | null {
  const [support, setSupport] = useState<VpnSupport | null>(null);
  useEffect((): (() => void) | undefined => {
    if (!__VPN__) return undefined;
    let live: boolean = true;
    const ask = (): void => {
      agentCapabilities().then(
        (offers: AgentOffers): void => { if (live) setSupport(offers.vpn); },
        (): void => { if (live) setSupport(null); },
      );
    };
    ask();
    const stop: () => void = eventEmitter.on<{ up: boolean }>('agent-socket-state', ({ up }): void => { if (up) ask(); else setSupport(null); });
    return (): void => { live = false; stop(); };
  }, []);
  return support;
}
