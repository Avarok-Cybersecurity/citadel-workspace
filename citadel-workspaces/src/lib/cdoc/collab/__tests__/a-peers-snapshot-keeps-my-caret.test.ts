/**
 * A peer's snapshot must not take the caret away from the person typing. A pull that brings a
 * snapshot newer than this replica's place in the log (a peer compacted while this replica
 * missed pushes) once re-opened the replica from it: the caret went to the top of the
 * document, the undo history went with the old replica, and the next keystroke landed far from
 * the person's own text. The snapshot is merged into the replica on screen instead.
 * Real replicas over the vendored engine; no stand-in for the CRDT.
 */
import { describe, expect, it } from 'vitest';
import type { EditorSession } from '../../editor/editor-session';
import { ALICE, BOB, converged, newDocument, openTab, type Tab } from './doubles/harness';
import { realReplicas, snapshotText, typeInto } from './doubles/real-replicas';
import type { ScriptedKernel } from './doubles/scripted-kernel';

type RealTab = Tab<EditorSession>;

async function aliceBehindBobsSnapshot(): Promise<{ kernel: ScriptedKernel; alice: RealTab; bob: RealTab }> {
  const { kernel, clock } = await newDocument({});
  const alice: RealTab = openTab(kernel, clock, ALICE, {}, realReplicas(), null);
  const bob: RealTab = openTab(kernel, clock, BOB, { snapshotAfterLocalUpdates: 3 }, realReplicas(), null);
  await alice.session.open();
  await bob.session.open();
  await kernel.settle([alice.session, bob.session]);
  await typeInto(alice.replica(), 'Hello');
  await kernel.settle([alice.session, bob.session]);
  kernel.dropPushesTo(ALICE, 3);
  await typeInto(bob.replica(), 'abc');
  await kernel.settle([alice.session, bob.session]);
  expect(kernel.sentOf('StoreSnapshot').map((r: { cid: bigint }): bigint => r.cid)).toEqual([BOB]);
  // Bob's next keystroke shows Alice the gap; her pull starts before Bob's snapshot.
  await typeInto(bob.replica(), 'd');
  await kernel.settle([alice.session, bob.session]);
  return { kernel, alice, bob };
}

describe("a peer's snapshot", () => {
  it('is merged into the replica on screen, which is never replaced', async () => {
    const { alice, bob } = await aliceBehindBobsSnapshot();
    expect(alice.replicas).toHaveLength(1);
    expect(await converged([alice, bob])).toBe(true);
    expect([...alice.problems, ...bob.problems]).toEqual([]);
  });

  it("leaves Alice's caret on her text: her next keystroke continues it", async () => {
    const { kernel, alice, bob } = await aliceBehindBobsSnapshot();
    await typeInto(alice.replica(), '!');
    await kernel.settle([alice.session, bob.session]);
    expect(await snapshotText(bob.replica())).toContain('abcdHello!');
  });
});
