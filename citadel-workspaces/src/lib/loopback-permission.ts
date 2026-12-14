/**
 * Whether the browser lets this page reach the agent on this device.
 *
 * Chrome asks before a website may connect to the loopback interface ("Local Network
 * Access"). Until the visitor answers, the page's WebSocket to the agent cannot open; if
 * they decline, it fails exactly as an agent that is not running does. Measured on Chrome
 * 153 against a running agent: the page said "Connection Failed ... Download Citadel",
 * which sends someone with a working agent to reinstall it.
 *
 * Chrome 153 names the permission `loopback-network` (split from the earlier
 * `local-network-access`); both are tried, newest first. A browser that knows neither has
 * no such gate, which is `unknown` here: nothing to explain.
 */
import { isLoopbackHost } from '@/lib/websocket-service/resolve-url';

export type LoopbackAccess = 'granted' | 'prompt' | 'denied' | 'unknown';

/**
 * The permission as it bears on this page: a page served from loopback reaches its agent through
 * its own origin's /ws, which the permission never governs, so there it reads as 'unknown'.
 * `pageHost`: location.host.
 */
export function accessForPage(pageHost: string, access: LoopbackAccess): LoopbackAccess {
  return isLoopbackHost(pageHost) ? 'unknown' : access;
}

export const LOOPBACK_PERMISSION_NAMES: readonly string[] = ['loopback-network', 'local-network-access'];

export interface LoopbackAccessReading {
  state: LoopbackAccess;
  /** The live status to watch for changes; null when the browser has no such permission. */
  status: PermissionStatus | null;
}

export async function readLoopbackAccess(permissions: Permissions | undefined): Promise<LoopbackAccessReading> {
  if (!permissions) return { state: 'unknown', status: null };
  for (const name of LOOPBACK_PERMISSION_NAMES) {
    try {
      // The DOM typings list only the permission names they know; these are newer.
      const status: PermissionStatus = await permissions.query({ name } as unknown as PermissionDescriptor);
      return { state: status.state, status };
    } catch {
      // This browser does not know that name; try the next.
    }
  }
  return { state: 'unknown', status: null };
}

/** What a page does when loopback access turns to granted. */
export type LoopbackGrantAction = 'reload' | 'probe';

/**
 * Which loopback dials this page made while the permission read `prompt`: the one place that
 * decides whether a grant needs a fresh page.
 *
 * A socket opened then waits on the prompt, and once the prompt is answered it stays stuck: Chrome
 * queues every later connection to the same host behind it (observed on Chrome 153), so only a
 * fresh page reaches the agent. With no such dial, nothing is stuck and the page dials at once.
 * Both the setup panel (use-loopback-access.ts) and the installed-agent watch ask this.
 */
export interface LoopbackDialLedger {
  /** Record a dial, with the permission as it read just before. */
  dialled(state: LoopbackAccess): void;
  actionOnGrant(): LoopbackGrantAction;
}

export function createLoopbackDialLedger(): LoopbackDialLedger {
  let dialledWhilePrompting: boolean = false;
  return {
    dialled: (state: LoopbackAccess): void => { if (state === 'prompt') dialledWhilePrompting = true; },
    actionOnGrant: (): LoopbackGrantAction => (dialledWhilePrompting ? 'reload' : 'probe'),
  };
}

/** This page's: written by the loopback probe (mobile-onboarding/loopback-probe.ts). */
export const pageLoopbackDials: LoopbackDialLedger = createLoopbackDialLedger();
