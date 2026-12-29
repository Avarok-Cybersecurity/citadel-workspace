/**
 * The VPN's slide in "What's new" (10 §10.7): its words and who it is for. The VPN itself -- its
 * settings, its words, its requests -- is lib/vpn and components/settings/vpn.
 *
 * The slide holds no switch yet: turning VPN on first asks consent (03 §3.7), which the agent records
 * through a request that does not exist yet. A switch here would be refused for every member.
 */
import type { VpnSupport } from 'citadel-internal-service-wasm-client';

export const VPN_FEATURE_ID: string = 'vpn';

/** Only a member whose agent has VPN on a computer is told: an in-page agent cannot run it. */
export function vpnAnnounceDue(support: VpnSupport | null): boolean {
  return support !== null && support !== 'NoDevice';
}

export const VPN_ANNOUNCE_COPY = {
  slideName: 'VPN, through servers you trust',
  lead: 'Citadel can now send this computer’s internet traffic through a server your workspace provides, '
    + 'so the network you are on sees only an encrypted connection.',
  sees: 'The server can see which sites you connect to, not what you send to sites that use HTTPS. '
    + 'You choose whether to use it, and Settings shows what each server keeps.',
  where: 'Turn it on in Settings → VPN. If the connection drops, internet is blocked until it is back, unless you turn that off.',
} as const;
