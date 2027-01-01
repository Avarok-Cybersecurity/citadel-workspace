/** The logo's own curve, whole and in parts, for the two loaders. Nothing here approximates the C with other shapes. */

/** The C at the full mark's weight, drawn from its tail. */
export const CURVE: string = 'M142.43 142.43A60 60 0 1 1 100 40';
/** A fifth of it, at the tail: turned by 45 degrees a step, the five of them are the whole curve. */
export const STEP_OF_CURVE: string = 'M142.43 142.43A60 60 0 0 1 100 160';
/** What moves along the step in hand. */
export const BEAD: string = 'M142.43 142.43A60 60 0 0 1 136.94 147.28';
export const ARROW_SHAFT: string = 'M100 40H162';
export const ARROW_HEAD: string = 'M146 24L162 40L146 56';
export const CURVE_BOX: string = '16 16 168 168';
export const CURVE_WIDTH: number = 14;

/** The kit's compact cut (stroke 22), for the sizes of a line of text. */
export const SMALL_CURVE: string = 'M141.01 141.01A58 58 0 1 1 100 42';
export const SMALL_ARROW: string = 'M100 42H158M141.76 25.76L158 42L141.76 58.24';
export const SMALL_BOX: string = '31 14.76 138 154.24';

/** The mark's width in px where it stands alone on the screen. */
export const SCREEN_MARK_PX: number = 164;
/** How many parts of the curve a load can have finished. */
export const PARTS: number = 5;

/** The parts of the curve that stand for `done` of `steps` finished. */
export function partsFinished(done: number, steps: number): number {
  return steps === 0 ? 0 : Math.floor((Math.max(0, done) / steps) * PARTS);
}
