/**
 * The short notice the canvas shows when a new snapshot moves the chosen peer's traffic to another
 * kind of path ("Messaging: Direct → Volunteer"), held for a few seconds. Choosing another peer is
 * not a change, and neither is the first snapshot.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';

type Seen = { peerId: string; seen: Record<TrafficClass, PathCategory | null> };
import { TRAFFIC_CLASSES, type PathCategory, type PathChoices, type TopologyGraph, type TrafficClass } from '@/lib/network-path/model';
import { panelView } from '@/lib/network-path/selection';
import { changeNotice } from '@/lib/network-path/summary';

const HOLD_MS: number = 4200;

function categories(graph: TopologyGraph, choices: PathChoices, peerId: string): Record<TrafficClass, PathCategory | null> {
  const inUse = (cls: TrafficClass): PathCategory | null => panelView(graph, choices, peerId, cls).inUseCategory;
  return { messaging: inUse('messaging'), media: inUse('media') };
}

export function usePathNotice(graph: TopologyGraph | null, choices: PathChoices, peerId: string | null): string | null {
  const last: MutableRefObject<Seen | null> = useRef<Seen | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect((): (() => void) | undefined => {
    if (graph === null || peerId === null || graph.nodes.get(peerId) === undefined) return undefined;
    const seen: Record<TrafficClass, PathCategory | null> = categories(graph, choices, peerId);
    const before: Seen | null = last.current;
    last.current = { peerId, seen };
    if (before === null || before.peerId !== peerId) return undefined;
    const lines: string[] = TRAFFIC_CLASSES.map((cls: TrafficClass): string | null => changeNotice(cls, before.seen[cls], seen[cls])).filter((s): s is string => s !== null);
    if (lines.length === 0) return undefined;
    setNotice(lines.join(' · '));
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => setNotice(null), HOLD_MS);
    return (): void => clearTimeout(timer);
  }, [graph, choices, peerId]);
  return notice;
}
