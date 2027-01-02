/**
 * Islands, as data: three glass islands set as the top bar is set: Start and the search on the
 * left, the windows and the desktops in the middle under the notch, the clock's end on the right.
 * They stand off the edge, and join into one shelf when they meet; it keeps the search a field
 * for as long as the three stand apart.
 */
import type { BarSpec } from '../bar-spec';

export const ISLANDS_BAR: BarSpec = {
  id: 'islands',
  name: 'Islands',
  about: 'Three glass islands off the edge: Start, the windows, the clock. They join when they meet.',
  note: null,
  fit: {
    inset: 20, pad: 96, start: 42, startWord: 50, findField: 168, findIcon: 36, tidy: 36,
    named: 200, namedLeast: 104, plate: 38, count: 22, stackStep: 0, stackMost: 1, between: 3, nameAt: 'beside', names: ['all', 'front'], openFrom: 0, keeps: 'search',
    desk: 26, deskOn: 8, deskTool: 34, box: 47, call: 112, callLeast: 54, vpn: 36, letter: 7.5, clock: 16,
  },
  room: { rest: 72, filled: 52 },
  sketch: { span: 'full', pieces: 3, floats: true, height: 52, ink: 'look' },
  phone: { height: 56, inset: 16, under: 72 },
};
