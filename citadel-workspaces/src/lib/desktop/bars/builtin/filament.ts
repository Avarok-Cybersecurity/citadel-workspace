/**
 * Filament, as data: a dock of plates off the edge, with a light under what is running. No window
 * carries its name in it (each says it on pointing, on focus and after a touch) and the search is
 * a glyph. While the window in front fills the screen the dock sinks, and what it keeps of the
 * foot is a thin line of the same lights, which brings it back.
 */
import type { BarSpec } from '../bar-spec';

export const FILAMENT_BAR: BarSpec = {
  id: 'filament',
  name: 'Filament',
  about: 'A dock of plates with a light under what is running. It sinks to a thin line under a full-screen window.',
  note: null,
  fit: {
    inset: 16, pad: 58, start: 44, startWord: 0, findField: 40, findIcon: 40, tidy: 40,
    named: 44, namedLeast: 44, plate: 44, count: 0, stackStep: 0, stackMost: 1, between: 2, nameAt: 'beside', names: ['none'], openFrom: Number.POSITIVE_INFINITY, keeps: 'names',
    desk: 26, deskOn: 8, deskTool: 34, box: 31, call: 112, callLeast: 54, vpn: 36, letter: 7.5, clock: 16,
  },
  room: { rest: 72, filled: 14 },
  sketch: { span: 'content', pieces: 1, floats: true, height: 56, ink: 'look' },
  phone: { height: 60, inset: 16, under: 76 },
};
