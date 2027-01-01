/**
 * A route the person chose is a preference: the panel names the path they chose rather than the one
 * in use, says when it was left because it stopped working, and the chat header says that a choice is
 * in force. An agent from before 0.15.43 says neither, and stays on a pin that fails.
 */
import { describe, expect, it } from 'vitest';
import { chosenRouteLabel, type ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import { chosenRouteOf } from '../chosen-route';
import { sampleSelection, sampleTopology, SPEC } from '@/test/network-topology-sample';
import { toChoice, toGraph } from '../graph';
import { coordinateKey, type PathChoices, type TopologyGraph } from '../model';
import { modeRule } from '../copy';
import { panelView, type PanelView, type PathRowView } from '../selection';
import type { WireSelection } from '../wire';

const graph: TopologyGraph = toGraph(sampleTopology(1n, 0));
const SAM: string = coordinateKey(SPEC.sam.p);

function view(selection: WireSelection): PanelView {
  const { peerId, cls, choice } = toChoice(selection);
  const choices: PathChoices = new Map([[peerId, new Map([[cls, choice]])]]);
  return panelView(graph, choices, SAM, cls);
}

const row = (v: PanelView, category: string): PathRowView => v.rows.find((r: PathRowView): boolean => r.category === category) as PathRowView;

/** Sam's media on our relay, with Direct chosen and left after it failed. */
const left: WireSelection = { ...sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], true, 'pinned_path_failing', 'failed'), pinned_path: 'direct', overridden: true };

describe('the panel', () => {
  it('marks the path that was chosen, not the one in use for now', () => {
    const v: PanelView = view(left);
    expect([row(v, 'direct').pinned, row(v, 'direct').action]).toEqual([true, null]);
    expect([row(v, 'owned_relay').pinned, row(v, 'owned_relay').action]).toEqual([false, 'pin']);
    expect([v.mode, v.overridden, v.chosenElsewhere]).toEqual(['manual', true, 'direct']);
  });

  it('says a choice that waits for the route in use to be done with, and warns of nothing', () => {
    const v: PanelView = view({ ...sampleSelection('sam', 'reliable', 'owned_relay', ['txe'], true), pinned_path: 'server_relay', overridden: false });
    expect([v.overridden, v.chosenElsewhere, v.warning]).toEqual([false, 'server_relay', null]);
    expect(row(v, 'owned_relay').pinned).toBe(false);
  });

  it('reads an older agent: the path in use is the chosen one, and nothing is promised about a failure', () => {
    const v: PanelView = view(sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], true));
    expect([row(v, 'owned_relay').pinned, v.overridden, v.chosenElsewhere]).toEqual([true, null, null]);
    expect(modeRule(v.mode, v.overridden)).toBe('uses the route you chose.');
    expect(modeRule('manual', false)).toBe('uses the route you chose. If it stops working, the best one is used until it is back.');
  });
});

describe('the chat header', () => {
  const direct: ChatPathLabel = { text: 'Direct', tooltip: null, kind: 'direct' };

  it('says the route was chosen, and in its explanation when it stopped working', () => {
    expect(chosenRouteLabel(direct, { overridden: false })).toEqual({ text: 'Route chosen by you', tooltip: 'Direct. Citadel uses this choice until you go back to automatic.', kind: 'direct', chosen: true });
    expect(chosenRouteLabel(direct, { overridden: true })).toMatchObject({ text: 'Route chosen by you', tooltip: 'Your chosen route stopped working. Using the best one until it is back.' });
  });

  it('says what the link is doing first, and nothing of a choice that is not there', () => {
    const healing: ChatPathLabel = { text: 'Reconnecting…', tooltip: null, kind: 'reconnecting' };
    expect(chosenRouteLabel(healing, { overridden: false })).toBe(healing);
    expect(chosenRouteLabel(direct, null)).toBe(direct);
  });

  it('reads the choice off the agent\'s selection', () => {
    expect(chosenRouteOf(left)).toEqual({ overridden: true });
    expect(chosenRouteOf(sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], true))).toEqual({ overridden: false });
    expect(chosenRouteOf(sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false))).toBeNull();
    expect(chosenRouteOf(null)).toBeNull();
  });
});
