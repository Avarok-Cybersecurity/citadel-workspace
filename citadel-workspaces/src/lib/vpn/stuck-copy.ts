/** What people read while VPN support cannot put back what an earlier tunnel changed. */
import type { VpnStuck } from 'citadel-internal-service-wasm-client';

/** 10 §10.3: what VPN support could not put back after an earlier tunnel. Only Rules leaves the internet blocked. */
export const STUCK_COPY: Readonly<Record<VpnStuck, string>> = {
  Device: 'VPN support could not close its network device. It keeps trying.',
  Route: 'VPN support could not remove a route. It keeps trying.',
  Dns: 'VPN support could not put back your DNS settings. It keeps trying.',
  Rules: 'VPN support could not remove its firewall rules, so the internet is still blocked.',
  Journal: 'VPN support could not clear its own record. It keeps trying.',
  Tool: 'VPN support could not run a system tool it needs.',
};

/** Said after every stuck sentence: the rules live only in the kernel, and the next start undoes rather than holds. */
export const STUCK_RESTART: string = 'If it stays, restart your computer.';
