/**
 * Today's events for Home, from the Calendar's own placement of one day (placement.ts): what has
 * not ended yet, with the start written as the Calendar writes it. An event the workspace's
 * Calendar shows from a space below is that space's; the rest are the workspace's own.
 */
import { chipWords } from '@/lib/calendar/chip-label';
import type { Chip } from '@/lib/calendar/placement';
import type { TodayEvent } from './catch-up';

const NO_NAME = (): string => '';

export function todayEvents(chips: readonly Chip[], displayZone: string, nowMs: bigint, homeNodeId: string): TodayEvent[] {
  return chips
    .filter((chip: Chip): boolean => chip.span.kind === 'all_day' || chip.span.endMs > nowMs)
    .map((chip: Chip): TodayEvent => ({
      id: chip.id,
      title: chip.title,
      startMs: chip.span.kind === 'all_day' ? null : chip.span.startMs,
      time: chipWords(chip, displayZone, NO_NAME).time,
      nodeId: chip.fromNode ?? homeNodeId,
      cancelled: chip.cancelled,
    }));
}
