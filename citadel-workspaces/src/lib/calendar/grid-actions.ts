/**
 * What a member does from the calendar's views: open an event (beside the chip it was opened from,
 * EventPopover.tsx) and make one on a day, at a time slot when the view has one (slot-at-point.ts).
 */
import type { CivilDate } from './generated/CivilDate';
import type { Chip } from './placement';

/** An event opened from its chip: the chip is where its details are shown. */
export interface OpenedChip {
  readonly chip: Chip;
  readonly anchor: HTMLElement;
}

export type OpenChip = (chip: Chip, anchor: HTMLElement) => void;

/** `slot`: the first minute of the time slot it was made at; null for a whole day (no time picked). */
export type CreateAt = (date: CivilDate, slot: number | null) => void;
