/**
 * Calling from a tab that does not hold the browser's WebSocket.
 *
 * One browser has one socket to the agent, owned by the elected leader tab.
 * The call lives in the tab whose session is in it; only the encoded frames
 * and the media-session requests cross to the leader (media-frame-relay.ts),
 * and inbound frames come back by cid. Unit tests pin each hop; only two live
 * tabs in one browser can prove the whole path, so this spec does.
 *
 * Layout: browser A holds alice. Browser B holds carol in its FIRST tab (the
 * leader) and bob in its SECOND tab (a follower). Every call below is bob's.
 *
 * Media is asserted through the call health readout (call-health-readout.ts): frames a
 * second, per direction, at each end, read after the moment that matters. The leader closing
 * mid-call is the case that broke live: the surviving tab rebuilt its media on a new socket,
 * its frame counter restarted, and the peer's agent dropped every new frame as stale.
 *
 * Not run by the lane that wrote it: it needs the shared backend.
 */
import { expect } from '@playwright/test';
import type { Browser, BrowserContext } from 'playwright';
import { connectPair, expectCallLive, type PeerSession } from './call-helpers.js';
import { signUp, newCallBrowser, isLeader, expectFramesFlowing } from './call-tabs.js';
import { expectHealthFlowing, carrierOf, pageNow, INBOUND, OUTBOUND } from './call-health-readout.js';
import { test } from '../fixtures/answered-test.js';

const stamp: number = Date.now();
const PASSWORD: string = 'test12345';
/** How long media may take to come back once the leader tab closes: election, a new socket, the claim, the media reopen. */
const HANDOVER_BOUND_MS: number = 30_000;
/** "Call again straight away": the owner was told "you're on another call" seconds after hanging up. */
const CALL_AGAIN_WITHIN_MS: number = 5_000;

let browserA: Browser;
let browserB: Browser;
let alice: PeerSession;
let carol: PeerSession;
let bob: PeerSession;

/** `from` hangs up; `to` calls back within CALL_AGAIN_WITHIN_MS, and `from` is rung and answers. */
async function hangUpAndCallAgain(from: PeerSession, to: PeerSession): Promise<void> {
  await from.page.getByTestId('call-leave').click();
  const hungUpAt: number = Date.now();
  // Seen live first: absence of a stage that was never there would pass at once.
  await expect(to.page.getByTestId('call-start-video')).toBeVisible({ timeout: CALL_AGAIN_WITHIN_MS });
  await to.page.getByTestId('call-start-video').click();
  expect(Date.now() - hungUpAt, `${to.username} could not call again within ${CALL_AGAIN_WITHIN_MS}ms`).toBeLessThan(CALL_AGAIN_WITHIN_MS);
  // A stale "busy" declines here instead of ringing.
  await expect(from.page.getByTestId('incoming-call-card')).toBeVisible({ timeout: 30_000 });
  await from.page.getByTestId('incoming-call-accept').click();
  await expectCallLive(to.page);
  await expectCallLive(from.page);
}

test.describe.serial('a call from a follower tab', () => {
  test.beforeAll(async () => {
    test.setTimeout(300_000);
    const a: { browser: Browser; context: BrowserContext } = await newCallBrowser();
    const b: { browser: Browser; context: BrowserContext } = await newCallBrowser();
    browserA = a.browser;
    browserB = b.browser;
    alice = await signUp(a.context, `pw_fcall_alice_${stamp}`, PASSWORD, true, true);
    carol = await signUp(b.context, `pw_fcall_carol_${stamp}`, PASSWORD, false, true);
    // Same browser, second tab: it must NOT clear storage, or it would sign carol out.
    bob = await signUp(b.context, `pw_fcall_bob_${stamp}`, PASSWORD, false, false);
    expect(await isLeader(carol.page), 'the first tab leads').toBe(true);
    expect(await isLeader(bob.page), 'bob is in a follower tab').toBe(false);
    await connectPair(alice, bob);
  });

  test.afterAll(async () => {
    await browserA?.close();
    await browserB?.close();
  });

  test('the follower offers calling', async () => {
    await expect(bob.page.getByTestId('call-start-video')).toBeVisible({ timeout: 120_000 });
  });

  test("an incoming call rings in bob's tab, and only there", async () => {
    await alice.page.getByTestId('call-start-video').click();
    await expect(bob.page.getByTestId('incoming-call-card')).toBeVisible({ timeout: 60_000 });
    await expect(carol.page.getByTestId('incoming-call-card')).toHaveCount(0);
    await bob.page.getByTestId('incoming-call-accept').click();
    await expectCallLive(alice.page);
    await expectCallLive(bob.page);
    // Both directions: bob's frames leave through carol's socket, alice's arrive by cid.
    await expectFramesFlowing(alice.page);
    await expectFramesFlowing(bob.page);
    // The leader relays; it renders no call of its own.
    await expect(carol.page.getByTestId('call-stage')).toHaveCount(0);
    await bob.page.getByTestId('call-leave').click();
    await expect(alice.page.getByTestId('call-stage')).toHaveCount(0, { timeout: 30_000 });
  });

  test('a call placed from the follower connects with media both ways', async () => {
    await bob.page.getByTestId('call-start-video').click();
    await expect(alice.page.getByTestId('incoming-call-card')).toBeVisible({ timeout: 60_000 });
    await alice.page.getByTestId('incoming-call-accept').click();
    await expectCallLive(bob.page);
    await expectCallLive(alice.page);
    expect(await carrierOf(bob.page), "bob's frames go through carol's tab").toBe('relays through another tab');
    const answeredAt: { bob: number; alice: number } = { bob: await pageNow(bob.page), alice: await pageNow(alice.page) };
    // The follower sends sound and video, and the peer receives and decodes them -- and back.
    await expectHealthFlowing(bob.page, [...OUTBOUND, ...INBOUND], answeredAt.bob, 30_000, 'bob, in the follower tab');
    await expectHealthFlowing(alice.page, [...INBOUND, ...OUTBOUND], answeredAt.alice, 30_000, 'alice, the peer');
    await expectFramesFlowing(alice.page);
    await expectFramesFlowing(bob.page);
  });

  test('the call survives the leader tab closing, with media back within the bound', async () => {
    const closedAt: number = Date.now();
    const since: { bob: number; alice: number } = { bob: await pageNow(bob.page), alice: await pageNow(alice.page) };
    await carol.page.close();
    await expect.poll(() => isLeader(bob.page), { timeout: HANDOVER_BOUND_MS }).toBe(true);
    const left = (): number => Math.max(1_000, HANDOVER_BOUND_MS - (Date.now() - closedAt));
    // The media sessions are re-opened on bob's new socket once it claims the session: inbound
    // sound and video resume in the surviving tab, and what it sends still reaches alice.
    await expectHealthFlowing(bob.page, [...INBOUND, ...OUTBOUND], since.bob, left(), 'bob, after the leader closed');
    await expectHealthFlowing(alice.page, INBOUND, since.alice, left(), 'alice, after bob\'s leader closed');
    expect(await carrierOf(bob.page), 'bob now carries his own call').toBe('holds the agent connection');
    await expectFramesFlowing(alice.page);
    await expectFramesFlowing(bob.page);
  });

  test('after hanging up, a call straight away rings rather than being declined as busy', async () => {
    test.setTimeout(240_000);
    await hangUpAndCallAgain(bob, alice);
    await hangUpAndCallAgain(alice, bob);
  });

  test("closing the call's tab ends the call for the peer", async () => {
    test.setTimeout(300_000);
    await bob.page.getByTestId('call-leave').click();
    await expect(alice.page.getByTestId('call-stage')).toHaveCount(0, { timeout: 30_000 });
    // bob leads now, so a fresh follower tab in his browser carries the next call.
    const dave: PeerSession = await signUp(bob.page.context(), `pw_fcall_dave_${stamp}`, PASSWORD, false, false);
    expect(await isLeader(dave.page)).toBe(false);
    await connectPair(alice, dave);
    await dave.page.getByTestId('call-start-audio').click();
    await expect(alice.page.getByTestId('incoming-call-card')).toBeVisible({ timeout: 60_000 });
    // Accept, not "Answer without video": that is offered only on a video call
    // (IncomingCallCard; call-ui.test.tsx pins its absence on an audio one), and
    // waiting for it on this audio call spent the whole test timeout.
    await alice.page.getByTestId('incoming-call-accept').click();
    await expectCallLive(alice.page);
    await dave.page.close();
    // Well inside the heartbeat timeout: the end is said by the leader, not inferred from silence.
    await expect(alice.page.getByTestId('call-stage')).toHaveCount(0, { timeout: 10_000 });
  });
});
