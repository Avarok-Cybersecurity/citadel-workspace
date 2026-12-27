/**
 * A server answers for the workspace and is not known to be it: what waits or stopped, where
 * traffic goes meanwhile, and what the person can do. No key is shown, and no server is called
 * confirmed.
 */
import type { VpnRetryReason, VpnStopReason } from 'citadel-internal-service-wasm-client';

export type KeyStop = Extract<VpnStopReason, 'WorkspaceKeyChanged' | 'WorkspaceNotConfirmed' | 'WorkspaceKeyUnreadable'>;
export type KeyWait = Extract<VpnRetryReason, 'ServerNotConfirmed' | 'ServerKeyUnreadable'>;

export interface KeyContext {
  workspace: string;
  /** As the helper last confirmed; null where the agent does not say, and then neither is claimed. */
  blocks: boolean | null;
  onlyNetworks: boolean;
  /** How long the block held ("10 minutes"); null where the agent gave no figure. */
  held: string | null;
}

export const isKeyStop = (reason: VpnStopReason): reason is KeyStop =>
  reason === 'WorkspaceKeyChanged' || reason === 'WorkspaceNotConfirmed' || reason === 'WorkspaceKeyUnreadable';

export const isKeyWait = (reason: VpnRetryReason): reason is KeyWait => reason === 'ServerNotConfirmed' || reason === 'ServerKeyUnreadable';

const UNREAD: string = 'because Citadel couldn\'t read the server key saved for this account, so it couldn\'t confirm the server. Your account is still on this device.';

const paused = (cx: KeyContext): string => (cx.onlyNetworks ? 'the networks you chose are blocked' : 'internet is blocked');
const outside = (cx: KeyContext): string => (cx.onlyNetworks ? 'traffic for the networks you chose leaves without the VPN' : 'your traffic leaves without the VPN');
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** Where traffic goes, as a sentence of its own; nothing where the agent does not say. */
function traffic(cx: KeyContext, until: boolean): readonly string[] {
  if (cx.blocks === null) return [];
  if (cx.blocks) return [`${capital(paused(cx))}${until ? ' until then' : ''}.`];
  return [until ? `Until then, ${outside(cx)}.` : `${capital(outside(cx))}.`];
}

export function keyWaitCopy(reason: KeyWait, cx: KeyContext): string {
  switch (reason) {
    case 'ServerNotConfirmed':
      return [`The VPN is waiting for ${cx.workspace}'s server to confirm that it is the right one.`, ...traffic(cx, true)].join(' ');
    case 'ServerKeyUnreadable':
      return [`The VPN is waiting, ${UNREAD}`, ...traffic(cx, false)].join(' ');
  }
}

export function keyStopCopy(reason: KeyStop, cx: KeyContext): string {
  switch (reason) {
    case 'WorkspaceKeyChanged': {
      const stopped: string = cx.blocks === true
        ? `${cx.workspace}'s key changed, so the VPN stopped and ${paused(cx)}.`
        : [`${cx.workspace}'s key changed, so the VPN stopped.`, ...traffic(cx, false)].join(' ');
      return `${stopped} Its server presented a different key than the one this account knows. Check with the person who runs ${cx.workspace} before you turn the VPN on again.`;
    }
    case 'WorkspaceNotConfirmed':
      return [`${cx.workspace}'s server didn't confirm that it is the right one${cx.held === null ? '' : ` for ${cx.held}`}, so the VPN stopped.`, ...traffic(cx, false)].join(' ');
    case 'WorkspaceKeyUnreadable':
      return [`The VPN stopped, ${UNREAD}`, ...traffic(cx, false)].join(' ');
  }
}
