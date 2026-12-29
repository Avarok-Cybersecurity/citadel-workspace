/** The route a person chose for one peer and class, as the chat header and the call window say it. */
import type { WireSelection } from './wire';

export interface ChosenRoute {
  /** It stopped working, and the agent uses the best one until it is back. */
  overridden: boolean;
}

/** Null while the agent chooses. An agent from before 0.15.43 never leaves a pin, and does not say so. */
export function chosenRouteOf(selection: WireSelection | null): ChosenRoute | null {
  return selection === null || !selection.pinned ? null : { overridden: selection.overridden === true };
}
