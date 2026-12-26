/**
 * The agent's side of the volunteer settings requests, for the rows' tests: every request is
 * recorded and answered as the agent would. The real request and response code runs; only the
 * socket is replaced (registerConversationSender is the seam the app itself installs).
 */
import type { VolunteerLimits, VolunteerSettings } from 'citadel-internal-service-wasm-client';
import { conversationSender, registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';

export type Asked = Array<[string, Record<string, unknown>]>;

export const ALICE: bigint = 42n;

const limits = (totalKbps: number, peerKbps: number, tunnels: number, peerTunnels: number): VolunteerLimits => ({
  network: { bandwidth_kbps: { total: totalKbps, per_peer: peerKbps }, tunnels: { total: tunnels, per_peer: peerTunnels } },
});

/** Not the core's preset on purpose: a page that reset to numbers of its own would not match. */
export const AGENT_DEFAULTS: VolunteerLimits = limits(7_000, 3_000, 6, 3);
export const AGENT_MAXIMA: VolunteerLimits = limits(1_000_000, 1_000_000, 16, 16);
export const HELD_LIMITS: VolunteerLimits = limits(5_000, 2_000, 4, 3);

export const UNCHOSEN: VolunteerSettings = {
  mode: {
    enabled: false, limits: HELD_LIMITS, help_with_calls: false, vpn_relay: false,
    vpn_limits: { bandwidth_kbps: { total: 'Unlimited', per_peer: 'Unlimited' } },
  },
  relay_use: 'workspace',
};

/** `inPage`: an in-page agent, whose forwarding pauses in a background tab; `holds`: what it starts with (UNCHOSEN). */
export interface FakeAgent { canVolunteer: boolean; refuse: boolean; failReads?: number; inPage?: boolean; holds?: VolunteerSettings }

export function fakeAgent(opts: FakeAgent): Asked {
  let failReads: number = opts.failReads ?? 0;
  const asked: Asked = [];
  let held: unknown = opts.holds ?? UNCHOSEN;
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const [variant, body] = Object.entries(request)[0] as [string, Record<string, unknown>];
    asked.push([variant, body]);
    const fail = (message: string): Record<string, unknown> => ({ VolunteerSettingsFailure: { cid: body.cid, request_id: body.request_id, message } });
    let answer: Record<string, unknown>;
    if (variant === 'GetVolunteerSettings' && failReads > 0) {
      failReads -= 1;
      answer = fail('store unreadable');
    } else if (variant === 'SetVolunteerSettings' && opts.refuse) {
      answer = fail('no session');
    } else {
      if (variant === 'SetVolunteerSettings') held = body.settings;
      answer = { VolunteerSettings: { cid: body.cid, request_id: body.request_id, settings: held, can_volunteer: opts.canVolunteer, pauses_in_background: opts.inPage === true, defaults: AGENT_DEFAULTS, maxima: AGENT_MAXIMA } };
    }
    queueMicrotask((): void => { eventEmitter.emit('websocket-message', answer); });
  });
  return asked;
}

/** Changes what the agent holds from outside this window, as the menu-bar switch does. */
export async function changeElsewhere(settings: VolunteerSettings): Promise<void> {
  await conversationSender()?.({ SetVolunteerSettings: { cid: ALICE, request_id: 'menu-bar', settings } });
}

/** The settings the last SetVolunteerSettings carried. */
export function lastSet(asked: Asked): VolunteerSettings | undefined {
  const sets: Asked = asked.filter(([v]: [string, Record<string, unknown>]): boolean => v === 'SetVolunteerSettings');
  return sets.at(-1)?.[1].settings as VolunteerSettings | undefined;
}

export const signedIn = async (): Promise<bigint | null> => ALICE;
