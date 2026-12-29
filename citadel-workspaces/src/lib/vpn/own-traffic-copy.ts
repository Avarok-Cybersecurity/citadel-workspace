/**
 * The words about Citadel's own traffic and the VPN (docs/plans/vpn/10-ui-ux.md §10.2). Each says
 * only what holds: the workspace's server sees the computer's address whatever is chosen, because
 * the connection to it carries the rest.
 */
import type { VpnAddressSeen } from 'citadel-internal-service-wasm-client';

export const OWN_TRAFFIC_COPY = {
  label: "Send Citadel's own traffic through the VPN too",
  what: "People you're connected to see the VPN server's address, not yours. Calls may be slower.",
  limits: "Your workspace's server still sees your real address, and anyone who already has it keeps it.",
  cannot: "Citadel can't do this on this computer's system, so apps can't connect to other Citadel servers while the VPN is on.",
} as const;

export const ADDRESS_SEEN_COPY: Readonly<Record<VpnAddressSeen, string>> = {
  CitadelIsOutside: "People you're connected to directly can see your real address.",
  OnlySomeNetworks: "People you're connected to directly can see your real address, because the VPN carries only the networks you chose.",
  NotYetAnswered: "People you're connected to directly can see your real address until your workspace's server confirms it keeps it private.",
  OlderWorkspace: "People you're connected to directly can see your real address, because your workspace's server is too old to keep it private.",
};
