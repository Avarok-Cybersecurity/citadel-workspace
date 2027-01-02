/** Baseline, as data: the familiar bar across the whole foot, drawn as the top bar's twin. */
import type { BarSpec } from '../bar-spec';

export const BASELINE_BAR: BarSpec = {
  id: 'baseline',
  name: 'Baseline',
  about: 'The familiar bar across the foot: Start in the corner, windows by name, the clock at the end.',
  note: null,
  fit: {
    inset: 0, pad: 72, start: 42, startWord: 50, findField: 176, findIcon: 36, tidy: 36,
    named: 220, namedLeast: 104, plate: 40, count: 22, stackStep: 0, stackMost: 1, between: 3, nameAt: 'beside', names: ['all', 'front'], openFrom: 0, keeps: 'names',
    desk: 26, deskOn: 8, deskTool: 34, box: 47, call: 112, callLeast: 54, vpn: 36, letter: 7.5, clock: 16,
  },
  room: { rest: 48, filled: 48 },
  sketch: { span: 'full', pieces: 1, floats: false, height: 48, ink: 'look' },
  phone: { height: 60, inset: 0, under: 0 },
};
