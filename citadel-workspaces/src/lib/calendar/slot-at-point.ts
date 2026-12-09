/**
 * The time slot under a pointer in a day's column of Week or Day: the column is the whole day top
 * to bottom, so a point's distance down it is a minute of the day, snapped down to the slot it
 * falls in. A new event made there starts at that slot and runs an hour, ending at the day's last
 * minute at the latest (an event's end is on the same day). Pure: the geometry is the input.
 */
import { clockOf } from './guide/guide-actions';

const DAY_MINUTES: number = 24 * 60;
/** The slot a point snaps to: the half hours the grid draws. */
export const SLOT_MINUTES: number = 30;
/** How long an event made at a slot runs. */
export const NEW_EVENT_MINUTES: number = 60;

/** The first minute of the slot `offsetY` px down a column `height` px tall. */
export function slotAt(offsetY: number, height: number): number {
  if (!(height > 0)) throw new Error(`a day's column has no height to place a point in (${height}px)`);
  const minute: number = (Math.min(Math.max(offsetY, 0), height) / height) * DAY_MINUTES;
  return Math.min(Math.floor(minute / SLOT_MINUTES) * SLOT_MINUTES, DAY_MINUTES - SLOT_MINUTES);
}

/** The start and end an event made at `slot` is drafted with, as the editor's "HH:MM" fields. */
export function slotTimes(slot: number): { start: string; end: string } {
  return { start: clockOf(slot), end: clockOf(Math.min(slot + NEW_EVENT_MINUTES, DAY_MINUTES - 1)) };
}
