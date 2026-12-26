/**
 * The switch row's state line (10 §10.4): one pill, one sentence, the actions it offers. Pure.
 *
 * Each action is one request: Turn VPN off and Cancel save `enabled: false`, Try again saves
 * `enabled: true` on the person's click, Choose another opens the server select; Pause, Resume,
 * Continue and Open System Settings are the agent's `VpnAct` (agentActionFor).
 */
import type { VpnAction, VpnOfferedServer, VpnRetryReason, VpnState, VpnStatus } from 'citadel-internal-service-wasm-client';
import { RETRY_COPY, STATE_COPY, STOP_COPY, VPN_COPY } from './copy';

export type StateAction = 'turn-off' | 'cancel' | 'choose-another' | 'try-again' | 'pause' | 'resume' | 'continue' | 'open-system-settings';

/** 10 §10.4's "Pause for 5 minutes". */
export const PAUSE_SECONDS: number = 300;

/** The agent action a row action sends; null for one that is a settings change or a focus. */
export function agentActionFor(action: StateAction): VpnAction | null {
  switch (action) {
    case 'pause': return { Pause: { seconds: PAUSE_SECONDS } };
    case 'resume': return 'Resume';
    case 'continue': return 'ContinueDespiteOverlap';
    case 'open-system-settings': return 'PrepareHelper';
    case 'turn-off': case 'cancel': case 'try-again': case 'choose-another': return null;
  }
}
export type StateTone = 'neutral' | 'good' | 'warn' | 'bad';

export interface StateLine {
  pill: string | null;
  tone: StateTone;
  sentence: string | null;
  actions: readonly StateAction[];
}

export interface StateContext {
  workspace: string;
  /** What to say where the workspace's server has no VPN (server-vpn.ts); null where it has, or has not said. */
  noServerVpn: string | null;
  /** Unix ms now. */
  nowMs: number;
  /** Unix ms the view arrived: a reconnect's delay counts from there (as lib/reconnect/retry-progress.ts). */
  receivedAtMs: number;
}

/** An offered server's label; null when the list does not hold it. Never a guessed name. */
export function serverLabel(offered: readonly VpnOfferedServer[], cid: bigint | null): string | null {
  if (cid === null) return null;
  return offered.find((s: VpnOfferedServer): boolean => s.cid === cid)?.label ?? null;
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** u64 arrives as a BigInt whatever its declared type: convert before any arithmetic. */
const ms = (value: bigint | number): number => Number(value);

function clock(totalSeconds: number): string {
  const s: number = Math.max(0, totalSeconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const line = (pill: string | null, tone: StateTone, sentence: string | null, actions: readonly StateAction[] = []): StateLine => ({ pill, tone, sentence, actions });

export function describeState(status: VpnStatus, offered: readonly VpnOfferedServer[], ctx: StateContext): StateLine {
  const server: string = serverLabel(offered, status.server) ?? VPN_COPY.aServer;
  const state: VpnState = status.state;
  if (typeof state === 'object') {
    if ('Reconnecting' in state) {
      const because: VpnRetryReason | null | undefined = state.Reconnecting.because;
      if (because != null) return line(STATE_COPY.reconnecting, 'warn', RETRY_COPY[because](server), ['turn-off']);
      const left: number = Math.max(0, Math.ceil((ctx.receivedAtMs + ms(state.Reconnecting.next_try_ms) - ctx.nowMs) / 1000));
      return line(STATE_COPY.reconnecting, 'warn', STATE_COPY.healing(state.Reconnecting.attempt, left), ['turn-off']);
    }
    if ('ChangingServer' in state) {
      return line(STATE_COPY.reconnecting, 'warn', capital(STATE_COPY.changing(server, serverLabel(offered, state.ChangingServer.next))), ['turn-off']);
    }
    if ('Paused' in state) {
      return line(STATE_COPY.paused(clock(Math.ceil((ms(state.Paused.until_ms) - ctx.nowMs) / 1000))), 'warn', STATE_COPY.pausedWhy, ['resume']);
    }
    // The agent's one word for a path the policy closes. With a server that has no VPN every path
    // is closed, the direct one too, so "only a relay reaches it" would be false.
    if (state.Stopped === 'RelayRuleClosed' && ctx.noServerVpn !== null) return line(STATE_COPY.off, 'bad', ctx.noServerVpn);
    const why: string = capital(STOP_COPY[state.Stopped](server, ctx.workspace));
    // Access removed: reconnecting would not help, so nothing is retried and the way out is off (10 §10.3).
    if (state.Stopped === 'NotForYou') return line(STATE_COPY.blocked, 'bad', why, ['turn-off']);
    const retry: boolean = state.Stopped === 'NoDatagramPath' || state.Stopped === 'PathTooNarrow' || state.Stopped === 'WorkspaceAway' || state.Stopped === 'ExitUnreachable';
    return line(STATE_COPY.off, 'bad', why, [retry ? 'try-again' : 'choose-another']);
  }
  switch (state) {
    case 'Off': return line(null, 'neutral', null);
    case 'WaitingForPermission': return line(STATE_COPY.waiting, 'warn', STATE_COPY.waitingPermission, ['open-system-settings']);
    case 'Connecting': return line(STATE_COPY.connecting, 'neutral', STATE_COPY.connectingTo(server), ['cancel']);
    case 'Connected': return line(STATE_COPY.connected, 'good', STATE_COPY.through(server, status.rtt_ms));
    case 'Blocked': return line(STATE_COPY.blocked, 'bad', STATE_COPY.blockedWhy, ['turn-off', 'pause']);
    case 'Limited': return line(STATE_COPY.limited, 'bad', STATE_COPY.limitedWhy(server), ['choose-another']);
    case 'NetworkNeedsSignIn': return line(STATE_COPY.waiting, 'warn', STATE_COPY.signIn, ['pause']);
    case 'AddressOverlap': return line(null, 'warn', capital(STATE_COPY.overlap(server)), ['continue', 'cancel']);
  }
}
