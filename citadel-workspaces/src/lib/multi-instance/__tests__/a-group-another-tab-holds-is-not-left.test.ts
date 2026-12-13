/**
 * The leader's group-hold gate (group-holds.ts): a tab's leave reaches the agent only when no
 * other tab of the session holds the group. Without it, a second window leaving an app's space
 * took the first window's running app out of its topic (UI run 49088609979).
 */
import { describe, expect, it } from 'vitest';
import { GROUP_HOLD, GroupHolds, gateGroupRequest } from '../group-holds';

const CID: bigint = 100n;
const KEY: Readonly<{ cid: bigint; mgid: bigint }> = { cid: 5n, mgid: 9n };
const hold: Record<string, unknown> = { [GROUP_HOLD]: { cid: CID, group_key: KEY } };
const leave = (id: string): Record<string, unknown> => ({ GroupLeave: { cid: CID, group_key: KEY, request_id: id } });

interface Gate { send: (payload: Record<string, unknown>, tab: string) => boolean; answers: Record<string, unknown>[]; holds: GroupHolds }

function gate(): Gate {
  const holds: GroupHolds = new GroupHolds();
  const answers: Record<string, unknown>[] = [];
  return { holds, answers, send: (payload, tab) => !gateGroupRequest(holds, payload, tab, (m) => answers.push(m)) };
}

describe('a group held by two tabs of one session', () => {
  it('is not left when one tab leaves; that tab is answered as left', () => {
    const g: Gate = gate();
    g.send(hold, 'tab-1');
    g.send(hold, 'tab-2');
    expect(g.send(leave('r-2'), 'tab-2'), 'the leave reached the agent while tab-1 held the group').toBe(false);
    expect(g.answers).toEqual([{ GroupLeaveSuccess: { cid: CID, group_key: KEY, request_id: 'r-2' } }]);
  });

  it('is left when the last tab leaves', () => {
    const g: Gate = gate();
    g.send(hold, 'tab-1');
    g.send(hold, 'tab-2');
    g.send(leave('r-2'), 'tab-2');
    expect(g.send(leave('r-1'), 'tab-1')).toBe(true);
    expect(g.answers).toHaveLength(1);
  });

  it('a closed tab holds nothing: the other tab\'s leave reaches the agent', () => {
    const g: Gate = gate();
    g.send(hold, 'tab-1');
    g.send(hold, 'tab-2');
    g.holds.dropTab('tab-1');
    expect(g.send(leave('r-2'), 'tab-2')).toBe(true);
  });

  it('a new leader holds nothing until the tabs declare again', () => {
    const g: Gate = gate();
    g.send(hold, 'tab-1');
    g.holds.clear();
    expect(g.send(leave('r-2'), 'tab-2')).toBe(true);
  });
});

describe('what the gate never keeps or forwards', () => {
  it('a hold declaration never reaches the agent', () => {
    expect(gate().send(hold, 'tab-1')).toBe(false);
  });

  it('a leave nobody declared, a chat group\'s, goes through as before', () => {
    expect(gate().send(leave('r-1'), 'tab-1')).toBe(true);
  });

  it('other requests go through', () => {
    expect(gate().send({ GroupMessage: { cid: CID, group_key: KEY, message: [1], request_id: 'r' } }, 'tab-1')).toBe(true);
  });
});
