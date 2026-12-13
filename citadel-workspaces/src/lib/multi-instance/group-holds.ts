/**
 * Which tabs hold each of a session's groups, kept by the leader, which every tab's agent
 * requests pass through.
 *
 * Group membership belongs to the SESSION at the agent, and every tab of the session shares it,
 * but each page counted only its own holders (install-plane-registry.ts). A second window that
 * opened an app's space and left it sent `GroupLeave` for the session: the first window's app,
 * still running, was out of its topic. Its sends failed and nothing reached it (UI run
 * 49088609979: B sent 22 group messages, 19 failed, after its second window went to Settings).
 *
 * So a page says which groups it holds (`__GroupHold`, never sent to the agent), and a tab's
 * `GroupLeave` goes to the agent only when no other tab holds that group. Otherwise the leader
 * answers it as left, for that tab. A leave for a group nobody declared goes through as before:
 * chat groups declare nothing.
 *
 * Pure: the answer to a kept leave is handed in.
 */
import { groupKeyToId, parseGroupKey } from '@/lib/group-conversations/group-key';

/** A page's declaration that it holds a group; the leader keeps it and the agent never sees it. */
export const GROUP_HOLD: string = '__GroupHold';

type Body = Readonly<Record<string, unknown>>;

/** `${cid}|${cid:mgid}`, or null for a body that names no session and group. */
function heldGroup(body: Body | undefined): string | null {
  if (body === undefined || typeof body.cid !== 'bigint') return null;
  try {
    return `${body.cid.toString()}|${groupKeyToId(parseGroupKey(body.group_key))}`;
  } catch {
    return null;
  }
}

function bodyOf(payload: Body, variant: string): Body | undefined {
  const body: unknown = payload[variant];
  return typeof body === 'object' && body !== null ? (body as Body) : undefined;
}

export class GroupHolds {
  private readonly byGroup: Map<string, Set<string>> = new Map<string, Set<string>>();

  hold(group: string, tab: string): void {
    const tabs: Set<string> = this.byGroup.get(group) ?? new Set<string>();
    tabs.add(tab);
    this.byGroup.set(group, tabs);
  }

  /** `tab` leaves `group`: whether the agent is to be told, because no other tab holds it. */
  leave(group: string, tab: string): boolean {
    const tabs: Set<string> | undefined = this.byGroup.get(group);
    tabs?.delete(tab);
    if (tabs !== undefined && tabs.size > 0) return false;
    this.byGroup.delete(group);
    return true;
  }

  /**
   * A tab that closed holds nothing. Its groups are not left: a reload is a close and an open, and
   * a group the session leaves cannot be joined again while it lives (the SDK keeps a left group's
   * state), so the reopened page would find itself out.
   */
  dropTab(tab: string): void {
    for (const [group, tabs] of [...this.byGroup]) {
      tabs.delete(tab);
      if (tabs.size === 0) this.byGroup.delete(group);
    }
  }

  /** A new leader starts empty; every tab declares again (group-hold-announcer.ts). */
  clear(): void {
    this.byGroup.clear();
  }
}

/**
 * Whether the leader dealt with `payload` from `tab` itself, so it must not reach the agent: a
 * hold declaration, or a leave another tab's hold keeps. `answer` gets the kept leave's success.
 */
export function gateGroupRequest(holds: GroupHolds, payload: Body, tab: string, answer: (message: Record<string, unknown>) => void): boolean {
  const declared: Body | undefined = bodyOf(payload, GROUP_HOLD);
  if (declared !== undefined) {
    const group: string | null = heldGroup(declared);
    if (group !== null) holds.hold(group, tab);
    return true;
  }
  const leave: Body | undefined = bodyOf(payload, 'GroupLeave');
  const group: string | null = heldGroup(leave);
  if (leave === undefined || group === null || holds.leave(group, tab)) return false;
  answer({ GroupLeaveSuccess: { cid: leave.cid, group_key: leave.group_key, request_id: leave.request_id } });
  return true;
}
