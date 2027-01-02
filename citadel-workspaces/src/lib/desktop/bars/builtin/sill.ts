/**
 * Sill, as data: the notch's twin at the foot. Black in both schemes, it rises out of the lower
 * edge and is only as wide as what it holds; only the window in front carries its name until the
 * desktop is very wide, and the others say theirs on pointing, on focus and after a touch.
 */
import type { BarSpec } from '../bar-spec';

export const SILL_BAR: BarSpec = {
  id: 'sill',
  name: 'Sill',
  about: 'The notch\'s twin: black, rising from the lower edge, as wide as what it holds.',
  note: null,
  fit: {
    inset: 0, pad: 64, start: 38, startWord: 0, findField: 220, findIcon: 36, tidy: 36,
    named: 200, namedLeast: 104, plate: 38, count: 22, stackStep: 0, stackMost: 1, between: 2, nameAt: 'beside', names: ['all', 'front'], openFrom: 2000, keeps: 'names',
    desk: 26, deskOn: 8, deskTool: 34, box: 40, call: 96, callLeast: 52, vpn: 36, letter: 7.5, clock: 16,
  },
  room: { rest: 46, filled: 46 },
  sketch: { span: 'content', pieces: 1, floats: false, height: 46, ink: 'black' },
  phone: { height: 60, inset: 0, under: 60 },
};
