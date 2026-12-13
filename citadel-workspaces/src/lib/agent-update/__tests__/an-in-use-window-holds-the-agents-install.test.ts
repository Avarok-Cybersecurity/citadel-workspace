/**
 * The agent installs a downloaded update by itself, restarting under every open window, unless a
 * connection has told it with `UpdateSetActivity` that it is in use (citadel-internal-service
 * updater/policy.rs `away`). The leader window, the one holding the socket, says so for the
 * whole browser (tell-agent-activity.ts).
 *
 * TEST FAKE: `send` records the request instead of writing to the agent's socket; it is the only I/O.
 */
import { describe, expect, it } from 'vitest';
import type { WindowReport } from '../idle-install';
import { tellAgentActivity, type ActivityRequest } from '../tell-agent-activity';

const NOW: number = 10_000_000;
const STALE: number = 90_000;
const at = (lastInputMs: number, reportedMs: number, busy: WindowReport['busy'] = []): WindowReport => ({ lastInputMs, busy, reportedMs });

function told(reports: WindowReport[], leader: boolean): ActivityRequest[] {
  const sent: ActivityRequest[] = [];
  tellAgentActivity({ reports, nowMs: NOW, staleMs: STALE, leader }, (r: ActivityRequest): void => { sent.push(r); });
  return sent;
}

describe('the agent hears whether this browser is in use', () => {
  it('the leader reports the latest input of any live window, in ms since the epoch', () => {
    const [r] = told([at(NOW - 60_000, NOW), at(NOW - 5_000, NOW - 1_000)], true);
    expect(r?.UpdateSetActivity.idle_since_ms).toBe(BigInt(NOW - 5_000));
    expect(r?.UpdateSetActivity.busy).toBe(false);
    expect(typeof r?.UpdateSetActivity.request_id).toBe('string');
  });

  it('is busy when any live window is in a call, a transfer, a draft or an unsaved edit', () => {
    expect(told([at(0, NOW), at(0, NOW, ['call'])], true)[0]?.UpdateSetActivity.busy).toBe(true);
  });

  it('leaves out a window that stopped reporting', () => {
    const [r] = told([at(NOW - 600_000, NOW), at(NOW, NOW - STALE - 1, ['call'])], true);
    expect(r?.UpdateSetActivity).toMatchObject({ idle_since_ms: BigInt(NOW - 600_000), busy: false });
  });

  it('a follower says nothing: the leader speaks for the browser on the one socket', () => {
    expect(told([at(NOW, NOW)], false)).toEqual([]);
  });
});
