/**
 * The desktop's VPN switch: what one press turns on, and what the switch says of the VPN as it is.
 * Pure. The agent's own switch outside the page picks a server the same way (kernel/vpn/tray/pick.rs),
 * and where nothing can be used unasked refuses; here the page can ask.
 */
import type { VpnOfferedServer, VpnServerChoice, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { consentDue } from './consent';
import { STATE_COPY } from './copy';
import type { StateLine, StateTone } from './state';

function offers(view: VpnView, choice: VpnServerChoice): boolean {
  const from = (source: VpnOfferedServer['source'], cid: bigint | null): boolean =>
    view.offered.some((s: VpnOfferedServer): boolean => s.source === source && (cid === null ? !s.new_since_agreed : s.cid === cid));
  if (choice === 'Automatic') return from('Workspace', null);
  return 'Person' in choice ? from('Person', choice.Person.cid) : from('Workspace', choice.WorkspaceServer.cid);
}

/**
 * The account's own settings, on, with a server it can use: the one it used last, its workspace's own,
 * then a person. One that needs no question comes before one that does.
 */
export function oneClick(view: VpnView, workspace: string): VpnSettings {
  const people: VpnServerChoice[] = view.offered.filter((s: VpnOfferedServer): boolean => s.source === 'Person').map((s: VpnOfferedServer): VpnServerChoice => ({ Person: { cid: s.cid } }));
  const order: VpnServerChoice[] = [view.settings.server, 'Automatic' as const, ...people].filter((c: VpnServerChoice): boolean => offers(view, c));
  const on = (server: VpnServerChoice): VpnSettings => ({ ...view.settings, enabled: true, server });
  const unasked: VpnServerChoice | undefined = order.find((c: VpnServerChoice): boolean => consentDue(view, on(c), workspace) === null);
  return on(unasked ?? order[0] ?? view.settings.server);
}

/** A pill without its ticking figures. */
export const withoutFigures = (pill: string): string => pill.replace(/ [\d:]+$/, '');

export interface TrayLine {
  tone: StateTone;
  /** Shown beside the switch; null where the switch alone says it: off, or connected. */
  word: string | null;
  /** The whole of it, for a pointer resting on the switch and for a screen reader. */
  says: string;
}

/** `cannot`: why the VPN cannot be turned on; null when it can, or is on. */
export function trayLine(line: StateLine, cannot: string | null): TrayLine {
  const pill: string = withoutFigures(line.pill);
  const why: string | null = cannot ?? line.sentence;
  return { tone: line.tone, word: pill === STATE_COPY.off || pill === STATE_COPY.connected ? null : pill, says: why === null ? pill : `${pill}. ${why}` };
}
