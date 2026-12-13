/**
 * Compute Pool between two real members (p2p-demo-design §4, §5).
 *
 * A and B are two browser CONTEXTS, so each has its own agent socket; A is the first member and
 * so the workspace's Admin. The app is signed with a key made for this run (apps-signing.ts) and
 * installed for the whole workspace through the page's apps transport (apps.ts says why).
 *
 *   1. A installs it; A and B each allow serve, call and topics in Apps -> Installed (each plane's
 *      data-allowed turns "true"), and both open the office whose page holds its zone. B is in the
 *      pool's topic only once B's agent opens the group's channel (`GroupChannelCreateSuccess`): a
 *      running zone means the app's init returned, not that its topic is open, and a job announced
 *      before B is in is one B never hears (the run computes it alone, so step 2 waits for it).
 *   2. P2P: A's job gets B's answer via p2p, verified; A's socket sent an agent IhttpSend to B and
 *      B's socket received IhttpFrameNotifications for B: the frames took the direct path.
 *   3. Relay forced: B's answer via relay, verified, and A sent no agent IhttpSend for it (step 2
 *      proved the same counter does count, so its standing still is evidence).
 *   B changes its permissions from steps 4 to 7 in a second window (apps-other-window.ts says why):
 *   the App Store is a page, so changing them in B's own window would close the app B serves from,
 *   and a closed app's refusal is the same frame as a revoked one's. `bRanThroughout` and
 *   `bRanThroughoutAgain` hold that it did not close, and each refusal must come on the first job
 *   after the change: the kernel tells B's own session, so the running window drops what it held.
 *   4. Denials: B revokes serve -> A's P2P call is refused; P2P-then-relay falls back and B answers
 *      via relay; B allows serve again but blocks A -> B is out of A's reach entirely: a block
 *      refuses every direction, the pool's topic too, so B never hears the job, never claims it and
 *      is never called, and A's job is done without B; B unblocks A -> B answers via p2p again.
 *   5. Revocation while running: A starts a SHA job and B revokes serve; B's answer comes within
 *      60 s, and A's next call is refused.
 *   6. Uninstall while running: both zones report that the app closed.
 *   7. Reinstalled without the relay pair, with B's serve revoked: P2P-then-relay may not fall
 *      back, so the call answers Unavailable("p2p").
 *   8. Two members in two tabs of one browser (apps-two-tabs.ts): each tab's app is handed its own
 *      session's frames only.
 *
 * Server and agent logs are NOT judged: the kernel logs commands at debug and the stack runs at
 * info, so "no IhttpSend in the server log" would hold whatever happened. The page's socket is
 * judged instead (apps-zone.ts).
 */
import type { Page } from 'playwright';
import { TestHarness, runTestMain, sleep, waitForP2PChannelReady } from '../lib/index.js';
import { openMultiWindowWorld, makePeers, type MultiWindowWorld, type PeersReady } from '../lib/multi-window-setup.js';
import { signComputePool, COMPUTE_POOL_ID, type SignedApp } from '../lib/apps-signing.js';
import { blockPeer, consentPeer, installSignedApp, readZoneLog, revokePeer, uninstallApp, type Plane, type ZoneLog } from '../lib/apps.js';
import { answered, joinedDuring, openPoolZone, placePoolZone, pressAppAction, runJob, runJobWithout, sessionCid, watchGroupWire, watchIhttpWire, type GroupWire, type JobRun, type WireCount } from '../lib/apps-zone.js';
import { runTwoTabVariant, type TwoTabResults } from '../lib/apps-two-tabs.js';
import { inAnotherWindow } from '../lib/apps-other-window.js';

const stamp: number = Date.now();
const A: string = `pool_a_${stamp}`;
const B: string = `pool_b_${stamp}`;
const X: string = `pool_x_${stamp}`;
const Y: string = `pool_y_${stamp}`;
const OFFICE: string = `Compute Pool ${stamp}`;
const ALL: Plane[] = ['serve', 'call', 'topics'];
const RELAY_PAIR: string[] = ['ihttp.serve', 'ihttp.call'];
const JOB_MS: number = 60_000;
/** Design §5 step 5: a revocation ends a running stream within the 60 s authorisation cache. */
const REVOKE_MS: number = 60_000;
const REFUSED: string = 'Unavailable("refused")';
const say = (step: string): void => console.log(`\n${'─'.repeat(50)}\n${step}\n${'─'.repeat(50)}`);

interface Results {
  peers: PeersReady; channelReady: boolean; installed: boolean; consented: boolean; mounted: boolean; inThePool: boolean; aHearsB: boolean;
  p2pJob: boolean; p2pOnTheWire: boolean;
  relayJob: boolean; relayOffTheP2pWire: boolean;
  revokedServeRefused: boolean; fallsBackToRelay: boolean; blockedOutOfReach: boolean; unblockedReaches: boolean;
  revokeEndsWithin60s: boolean; nextCallRefused: boolean; bRanThroughout: boolean;
  uninstallClosesBothZones: boolean;
  inThePoolAgain: boolean; noRelayNoFallback: boolean; bRanThroughoutAgain: boolean;
  twoTabs: TwoTabResults | null;
}

const heard = (who: string): RegExp => new RegExp(`^\\[app info\\] member ${who} is here$`);
const p2pOk = (run: JobRun): boolean => answered(run.answer) && run.answer?.via === 'p2p' && run.verified === true;
const relayOk = (run: JobRun): boolean => answered(run.answer) && run.answer?.via === 'relay' && run.verified === true;
const refusedOverP2p = (run: JobRun, note: string): boolean => run.answer?.via === 'p2p' && run.answer.note === note;

/** The host's line for a zone of `installId` closing, for whatever reason (page-runtime.ts `audit`). */
const closedLine = (installId: string): RegExp => new RegExp(`^\\[apps\\] ${COMPUTE_POOL_ID.replace(/\./g, '\\.')} \\(install ${installId}, zone [^)]+\\) closed: `);

/** Both zones say the app closed for install `installId`. */
async function bothZonesClosed(logs: readonly ZoneLog[], marks: readonly number[], installId: string): Promise<boolean> {
  const closed: RegExp = closedLine(installId);
  const seen: Array<RegExpExecArray | null> = await Promise.all(logs.map((log: ZoneLog, i: number) => log.find(closed, marks[i], REVOKE_MS)));
  return seen.every((m: RegExpExecArray | null) => m !== null);
}

/**
 * B's app ran the whole time from `from`: no close of the install logged, and its zone still running.
 * A closed app refuses every call as a revoked one does (Cancel{Refused}), so without this a
 * refusal proves nothing about revocation: B leaving the space would pass for it.
 */
async function ranThroughout(page: Page, log: ZoneLog, from: number, installId: string): Promise<boolean> {
  const closed: RegExp = closedLine(installId);
  const closes: string[] = log.lines.slice(from).filter((line: string): boolean => closed.test(line));
  if (closes.length > 0) console.log(`  B's app closed while it should have been running: ${closes.join(' | ')}`);
  return closes.length === 0 && (await page.getByTestId('app-zone-host').getAttribute('data-app-state')) === 'running';
}

async function runTest(): Promise<boolean> {
  const harness: TestHarness = await TestHarness.create({
    testName: 'Compute Pool P2P Test', reportFileName: 'APPS_COMPUTE_POOL_TEST_REPORT.json',
    metadata: { a: A, b: B, x: X, y: Y, office: OFFICE }, restartBackend: true,
  });
  const world: MultiWindowWorld = await openMultiWindowWorld();
  const { a1: a, b } = world;
  /** B's permissions, changed in a second window of B's browser while `b` keeps the app running. */
  const asB = (act: (page: Page) => Promise<void>): Promise<void> => inAnotherWindow(world.bContext, B, 'B/window 2', act);
  // Before the first navigation, so every socket and every app line is seen.
  const aLog: ZoneLog = readZoneLog(a, 'A');
  const bLog: ZoneLog = readZoneLog(b, 'B');
  const aWire: WireCount = watchIhttpWire(a);
  const bWire: WireCount = watchIhttpWire(b);
  const aGroups: GroupWire = watchGroupWire(a);
  const bGroups: GroupWire = watchGroupWire(b);
  const r: Results = {
    peers: { accounts: false, registered: false, conversations: false, talking: false }, channelReady: false, installed: false, consented: false, mounted: false, inThePool: false, aHearsB: false,
    p2pJob: false, p2pOnTheWire: false, relayJob: false, relayOffTheP2pWire: false,
    revokedServeRefused: false, fallsBackToRelay: false, blockedOutOfReach: false, unblockedReaches: false,
    revokeEndsWithin60s: false, nextCallRefused: false, bRanThroughout: false, uninstallClosesBothZones: false, inThePoolAgain: false, noRelayNoFallback: false, bRanThroughoutAgain: false, twoTabs: null,
  };
  try {
    say('STEP 1: A installs the Compute Pool; A and B allow it and open its zone');
    r.peers = await makePeers(world, A, B, harness.uxTracker);
    if (!Object.values(r.peers).every(Boolean)) throw new Error(`setup did not complete: ${JSON.stringify(r.peers)}`);
    r.channelReady = (await waitForP2PChannelReady(a, A, B, 60_000)) && (await waitForP2PChannelReady(b, B, A, 60_000));
    const app: SignedApp = await signComputePool();
    const installId: string = await installSignedApp(a, app, []);
    r.installed = true;
    await placePoolZone(a, OFFICE);
    await consentPeer(a, installId, ALL);
    await consentPeer(b, installId, ALL);
    r.consented = true;
    const [bJoins, aHeard]: [number, number] = [bGroups.mark(), aLog.lines.length];
    await openPoolZone(a, OFFICE);
    await openPoolZone(b, OFFICE);
    r.mounted = true;
    const bCid: string = await sessionCid(b);
    r.inThePool = await bGroups.inGroup(bCid, bJoins, JOB_MS);
    // The app's own word: B announces itself on its first tick in the topic, and A logs hearing it.
    r.aHearsB = (await aLog.find(heard(B), aHeard, JOB_MS)) !== null;

    say('STEP 2: a job over P2P');
    const [sent2, recv2] = [aWire.sentTo(bCid), bWire.receivedFor(bCid)];
    const marks2: [number, number] = [aGroups.mark(), bGroups.mark()];
    r.p2pJob = p2pOk(await runJob(a, aLog, 'run-primes', B, JOB_MS));
    r.p2pOnTheWire = aWire.sentTo(bCid) > sent2 && bWire.receivedFor(bCid) > recv2;
    // A's announce and B's claim, as the sockets carried them: a red step 2 names its own cause.
    console.log(`  group frames: A ${aGroups.describe(marks2[0])}; B ${bGroups.describe(marks2[1])}`);

    say('STEP 3: the relay, forced');
    await pressAppAction(a, 'mode-relay');
    const sent3: number = aWire.sentTo(bCid);
    r.relayJob = relayOk(await runJob(a, aLog, 'run-primes', B, JOB_MS));
    r.relayOffTheP2pWire = r.p2pOnTheWire && aWire.sentTo(bCid) === sent3;

    say('STEP 4: B revokes serve, then blocks A, then unblocks A');
    const bFrom4: number = bLog.lines.length;
    const marks4: [number, number] = [aGroups.mark(), bGroups.mark()];
    await asB((w: Page) => revokePeer(w, installId, 'serve'));
    await pressAppAction(a, 'mode-p2p');
    const revoked: JobRun = await runJob(a, aLog, 'run-primes', B, JOB_MS);
    r.revokedServeRefused = refusedOverP2p(revoked, REFUSED);
    await pressAppAction(a, 'mode-prefer');
    r.fallsBackToRelay = relayOk(await runJob(a, aLog, 'run-primes', B, JOB_MS));
    await asB(async (w: Page) => { await consentPeer(w, installId, ['serve']); await blockPeer(w, installId, A, true); });
    await pressAppAction(a, 'mode-p2p');
    // Not a refusal from B: a block refuses the topic too (kernel peer_rules.rs), so B never claims.
    const blocked: { done: boolean; peerAnswered: boolean } = await runJobWithout(a, aLog, 'run-primes', B, JOB_MS);
    r.blockedOutOfReach = blocked.done && !blocked.peerAnswered;
    await asB((w: Page) => blockPeer(w, installId, A, false));
    r.unblockedReaches = p2pOk(await runJob(a, aLog, 'run-primes', B, JOB_MS));
    // A pool gone silent (UI runs 48933803375, 49079048814) reads the same in every result: this names the side.
    console.log(`  group tally: A ${aGroups.tally(marks4[0])}; B ${bGroups.tally(marks4[1])}`);

    say('STEP 5: B revokes serve while a SHA job runs');
    const mark5: number = aLog.lines.length;
    const marks5: [number, number] = [aGroups.mark(), bGroups.mark()];
    await pressAppAction(a, 'run-sha');
    await asB((w: Page) => revokePeer(w, installId, 'serve'));
    const ended: RegExpExecArray | null = await aLog.find(new RegExp(`^\\[app info\\] answer from ${B} via p2p: (.+)$`), mark5, REVOKE_MS);
    console.log(`  B's answer to the running job: ${ended?.[1] ?? 'none within 60 s'}`);
    r.revokeEndsWithin60s = ended !== null;
    r.nextCallRefused = refusedOverP2p(await runJob(a, aLog, 'run-primes', B, JOB_MS), REFUSED);
    console.log(`  group tally: A ${aGroups.tally(marks5[0])}; B ${bGroups.tally(marks5[1])}`);

    say('STEP 6: A uninstalls while a job runs; both zones close');
    await asB((w: Page) => consentPeer(w, installId, ['serve']));
    r.bRanThroughout = await ranThroughout(b, bLog, bFrom4, installId);
    const marks6: number[] = [aLog.lines.length, bLog.lines.length];
    await pressAppAction(a, 'run-sha');
    await uninstallApp(a, installId);
    r.uninstallClosesBothZones = await bothZonesClosed([aLog, bLog], marks6, installId);

    say('STEP 7: reinstalled without the relay pair; P2P-then-relay cannot fall back');
    const noRelay: string = await installSignedApp(a, app, RELAY_PAIR);
    await consentPeer(a, noRelay, ALL);
    // A new install is a new topic group: B must be in it before A's job, as in step 1. B's answer,
    // given in its second window, starts B's zone at once, before A's: B founds the group and A joins.
    const bJoins7: number = bGroups.mark();
    r.inThePoolAgain = await joinedDuring(bGroups, bCid, async (): Promise<void> => {
      await asB((w: Page) => consentPeer(w, noRelay, ALL));
      await openPoolZone(a, OFFICE);
      await openPoolZone(b, OFFICE);
    }, JOB_MS);
    console.log(`  group frames: B ${bGroups.describe(bJoins7)}`);
    const bFrom7: number = bLog.lines.length;
    await asB((w: Page) => revokePeer(w, noRelay, 'serve'));
    await pressAppAction(a, 'mode-prefer');
    r.noRelayNoFallback = refusedOverP2p(await runJob(a, aLog, 'run-primes', B, JOB_MS), 'Unavailable("p2p")');
    r.bRanThroughoutAgain = await ranThroughout(b, bLog, bFrom7, noRelay);

    say('STEP 8: two members, two tabs, one agent socket');
    r.twoTabs = await runTwoTabVariant(world.browser, noRelay, OFFICE, X, Y, harness.uxTracker);

    console.log(`\n${'='.repeat(60)}\nRESULTS\n${'='.repeat(60)}`);
    for (const [name, value] of Object.entries(r)) console.log(`  ${name.padEnd(26)} ${typeof value === 'boolean' ? (value ? 'PASS' : 'FAIL') : JSON.stringify(value)}`);
    const nested = (v: unknown): boolean => (typeof v === 'boolean' ? v : v !== null && typeof v === 'object' && Object.values(v).every(nested));
    const passed: boolean = Object.values(r).every(nested);
    harness.finalize(passed, r as unknown as Record<string, unknown>);
    return passed;
  } finally {
    await sleep(500);
    await world.browser.close();
  }
}

runTestMain(runTest);
