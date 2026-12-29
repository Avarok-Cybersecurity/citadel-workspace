/**
 * The switch row's state line (10 §10.4): one pill, one sentence, the actions it offers. Pure.
 *
 * Each action is one request: Turn VPN off and Cancel save `enabled: false`, Try again saves
 * `enabled: true` on the person's click, Choose another opens the server select; Pause, Resume,
 * Continue and Open System Settings are the agent's `VpnAct` (agentActionFor).
 */
import type { VpnAction, VpnOfferedServer, VpnRetryReason, VpnState, VpnStopReason, VpnStatus } from 'citadel-internal-service-wasm-client';
import { STATE_COPY, VPN_COPY } from './copy';
import { holdWords } from './duration';
import { isKeyStop, isKeyWait, keyStopCopy, keyWaitCopy, type KeyContext } from './server-key-copy';
import { agentSilent, GOES_OUTSIDE, LEFT_OUTSIDE, RETRY_COPY, STOP_COPY } from './why-copy';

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
  pill: string;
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
  /** The measured round trip through the tunnel; null where the agent reports none. */
  rttMs: number | null;
  /** How long the kill switch holds without the agent (VpnView.kill_switch_hold_secs). */
  holdSecs: number;
  /** Only the networks the person chose go through the VPN. */
  onlyNetworks: boolean;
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

const line = (pill: string, tone: StateTone, sentence: string | null, actions: readonly StateAction[] = []): StateLine => ({ pill, tone, sentence, actions });

const sentences = (...said: readonly (string | false)[]): string => said.filter(Boolean).join(' ');

/** The VPN is over: whether the kill switch still blocks, by what the helper last confirmed, and the way out of that. */
function over(pill: string, why: string, blocking: boolean | null | undefined, otherwise: readonly StateAction[]): StateLine {
  if (blocking === true) return line(STATE_COPY.blocked, 'bad', sentences(why, STATE_COPY.blockedUntilOff), ['turn-off']);
  if (blocking === false) return line(pill, 'bad', why, otherwise);
  return line(pill, 'bad', sentences(why, STATE_COPY.maybeBlocked), ['turn-off', ...otherwise.filter((a: StateAction) => a !== 'turn-off')]);
}

const keyContext = (status: VpnStatus, ctx: StateContext): KeyContext => ({
  workspace: ctx.workspace,
  blocks: status.blocking ?? null,
  onlyNetworks: ctx.onlyNetworks,
  held: ctx.holdSecs > 0 ? holdWords(ctx.holdSecs) : null,
});

/** What a new try with the same server may get past. */
const RETRIED: ReadonlySet<VpnStopReason> = new Set<VpnStopReason>(['NoDatagramPath', 'PathTooNarrow', 'WorkspaceAway', 'ExitUnreachable', 'CouldNotStart', 'HelperRefused']);

export function describeState(status: VpnStatus, offered: readonly VpnOfferedServer[], ctx: StateContext): StateLine {
  const server: string = serverLabel(offered, status.server) ?? VPN_COPY.aServer;
  const state: VpnState = status.state;
  // As the helper last confirmed. An older agent leaves it out, and then no line claims a block.
  const blocks: boolean = status.blocking === true;
  if (typeof state === 'object') {
    if ('Reconnecting' in state) {
      const because: VpnRetryReason | null | undefined = state.Reconnecting.because;
      if (because != null && isKeyWait(because)) return line(STATE_COPY.reconnecting, 'warn', keyWaitCopy(because, keyContext(status, ctx)), ['turn-off']);
      const open: string | false = status.blocking === false && STATE_COPY.nothingBlocked;
      if (because != null) return line(STATE_COPY.reconnecting, 'warn', sentences(RETRY_COPY[because](server), open), ['turn-off']);
      // Zero is a connection that is healing now: there is no next try to count to.
      if (ms(state.Reconnecting.next_try_ms) === 0) return line(STATE_COPY.reconnecting, 'warn', blocks ? STATE_COPY.internetPaused : null, ['turn-off']);
      const left: number = Math.max(0, Math.ceil((ctx.receivedAtMs + ms(state.Reconnecting.next_try_ms) - ctx.nowMs) / 1000));
      return line(STATE_COPY.reconnecting, 'warn', sentences(STATE_COPY.healing(state.Reconnecting.attempt, left), blocks && STATE_COPY.internetPaused, open), ['turn-off']);
    }
    if ('ChangingServer' in state) {
      return line(STATE_COPY.reconnecting, 'warn', capital(STATE_COPY.changing(server, serverLabel(offered, state.ChangingServer.next))), ['turn-off']);
    }
    if ('TurningOff' in state) {
      const silent: boolean = state.TurningOff.because === 'HelperNotAnswering';
      return line(STATE_COPY.turningOff, 'warn', silent ? STATE_COPY.helperSilent : STATE_COPY.turningOffWhy, ['turn-off']);
    }
    if ('Paused' in state) {
      return line(STATE_COPY.paused(clock(Math.ceil((ms(state.Paused.until_ms) - ctx.nowMs) / 1000))), 'warn', STATE_COPY.pausedWhy, ['resume']);
    }
    if (state.Stopped === 'AgentSilent') {
      return line(STATE_COPY.stopped, 'bad', agentSilent(ctx.holdSecs > 0 ? holdWords(ctx.holdSecs) : null, ctx.onlyNetworks), ['try-again', 'turn-off']);
    }
    if (isKeyStop(state.Stopped)) {
      // Another key: only the person's own check gets past it, so no try is offered.
      const actions: readonly StateAction[] = state.Stopped === 'WorkspaceKeyChanged' ? ['turn-off'] : ['try-again', 'turn-off'];
      return line(blocks ? STATE_COPY.blocked : STATE_COPY.stopped, 'bad', sentences(keyStopCopy(state.Stopped, keyContext(status, ctx)), status.blocking == null && STATE_COPY.maybeBlocked), actions);
    }
    // The agent's one word for a path the policy closes. With a server that has no VPN every path
    // is closed, the direct one too, so "only a relay reaches it" would be false.
    if (state.Stopped === 'RelayRuleClosed' && ctx.noServerVpn !== null && !blocks) return over(STATE_COPY.stopped, ctx.noServerVpn, status.blocking, []);
    const why: string = capital(STOP_COPY[state.Stopped](server, ctx.workspace));
    // Access removed: reconnecting would not help, so nothing is retried.
    if (state.Stopped === 'NotForYou') return over(STATE_COPY.stopped, why, status.blocking, ['turn-off']);
    const retry: boolean = RETRIED.has(state.Stopped);
    const outside: string | false = status.blocking === false && LEFT_OUTSIDE.has(state.Stopped) && GOES_OUTSIDE;
    return over(STATE_COPY.stopped, sentences(why, outside), status.blocking, [retry ? 'try-again' : 'choose-another']);
  }
  switch (state) {
    // Only what the person turned off: a VPN that ended by itself is Stopped, with its switch still on.
    case 'Off': return line(STATE_COPY.off, 'neutral', null);
    case 'WaitingForPermission': return line(STATE_COPY.waiting, 'warn', STATE_COPY.waitingPermission, ['open-system-settings']);
    case 'Connecting': return line(STATE_COPY.connecting, 'neutral', STATE_COPY.connectingTo(server), ['cancel']);
    case 'Connected': return line(STATE_COPY.connected, 'good', STATE_COPY.through(server, ctx.rttMs));
    case 'Blocked': return line(STATE_COPY.blocked, 'bad', STATE_COPY.blockedWhy, ['turn-off', 'pause']);
    case 'Limited': return over(STATE_COPY.limited, STATE_COPY.limitedWhy(server), status.blocking, ['choose-another']);
    case 'NetworkNeedsSignIn': return line(STATE_COPY.waiting, 'warn', STATE_COPY.signIn, ['pause']);
    case 'AddressOverlap': return line(STATE_COPY.waiting, 'warn', capital(STATE_COPY.overlap(server)), ['continue', 'cancel']);
  }
}
