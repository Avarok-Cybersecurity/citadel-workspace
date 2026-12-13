/**
 * Compute Pool steps 4 and 5 failed in two runs (UI runs 48933803375 and 49079048814) with the
 * agent delivering no group message to either member from shortly after step 3 until the install
 * was removed, while both apps kept running and stayed in the pool. The agent does not log a
 * group send, so a run could not say which side went silent: an app that stopped publishing, an
 * agent that refused the send, the server refusing it, or a relay that accepted it and delivered
 * nothing. The tally counts each of those frames per session, so the next red run names one.
 */
import { describe, it, expect } from 'vitest';
import type { Page } from 'playwright';
import { watchGroupWire, type GroupWire } from '../apps-zone.js';

type FrameListener = (frame: { payload: string }) => void;

function pageWithSocket(): { page: Page; receive: (payload: string) => void; send: (payload: string) => void } {
  const listeners: Record<string, FrameListener[]> = { framereceived: [], framesent: [] };
  const socket = { on: (event: string, listener: FrameListener): void => { listeners[event]?.push(listener); } };
  const page = { on: (event: string, listener: (ws: typeof socket) => void): void => { if (event === 'websocket') listener(socket); } };
  const fire = (event: string) => (payload: string): void => { for (const l of listeners[event]) l({ payload }); };
  return { page: page as unknown as Page, receive: fire('framereceived'), send: fire('framesent') };
}

const sent = (cid: string): string => `{"GroupMessage":{"cid":${cid},"message":[1],"group_key":{"cid":1,"mgid":2},"request_id":"r"}}`;
const accepted = (cid: string): string => `{"GroupMessageSuccess":{"cid":${cid},"group_key":{"cid":1,"mgid":2},"request_id":"r"}}`;
const failed = (cid: string): string => `{"GroupMessageFailure":{"cid":${cid},"message":"Group Connection not found","request_id":"r"}}`;
const refused = (cid: string): string => `{"GroupMessageRefusedNotification":{"cid":${cid},"group_key":{"cid":1,"mgid":2},"refusal":"NotAMember"}}`;
const heard = (cid: string): string => `{"GroupMessageNotification":{"cid":${cid},"peer_cid":9,"message":[1]}}`;

describe('the group tally', () => {
  it('counts what a session sent, what the agent accepted, failed or the server refused, and what it heard', () => {
    const { page, receive, send } = pageWithSocket();
    const groups: GroupWire = watchGroupWire(page);
    send(sent('42'));
    receive(accepted('42'));
    send(sent('42'));
    receive(failed('42'));
    send(sent('42'));
    receive(refused('42'));
    receive(heard('42'));
    expect(groups.tally(0)).toBe('42: sent 3, accepted 1, failed 1, refused 1, heard 1');
  });

  it('counts from the mark, per session', () => {
    const { page, receive, send } = pageWithSocket();
    const groups: GroupWire = watchGroupWire(page);
    send(sent('42'));
    const from: number = groups.mark();
    send(sent('7'));
    receive(accepted('7'));
    expect(groups.tally(from)).toBe('7: sent 1, accepted 1, failed 0, refused 0, heard 0');
  });

  it('says so when nothing was on the wire', () => {
    const { page } = pageWithSocket();
    expect(watchGroupWire(page).tally(0)).toBe('no group frames');
  });
});
