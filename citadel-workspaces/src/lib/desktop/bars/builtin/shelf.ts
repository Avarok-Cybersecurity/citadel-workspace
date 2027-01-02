/**
 * Shelf, as data: a tall bar across the foot on which every window stands as a small picture of
 * itself with its name under it (lib/desktop/bars/window-pictures.ts says what a picture is and
 * when there is none). An app's windows stand as a fan of up to three pictures; short of room
 * the names go first and the pictures stay.
 */
import { UNSEEN_WATCHERS } from '../../seen-by-others';
import type { BarSpec } from '../bar-spec';

export const SHELF_BAR: BarSpec = {
  id: 'shelf',
  name: 'Shelf',
  about: 'A tall bar with a small picture of each window and its name under it.',
  note: `The pictures stay in this page: they are never stored or sent. While you share your screen from here, icons stand in for them. ${UNSEEN_WATCHERS}`,
  fit: {
    inset: 0, pad: 64, start: 46, startWord: 50, findField: 176, findIcon: 40, tidy: 44,
    named: 96, namedLeast: 70, plate: 68, count: 0, stackStep: 14, stackMost: 3, between: 2, nameAt: 'under', names: ['all', 'none'], openFrom: 0, keeps: 'names',
    desk: 26, deskOn: 8, deskTool: 34, box: 47, call: 112, callLeast: 54, vpn: 36, letter: 7.5, clock: 16,
  },
  room: { rest: 66, filled: 66 },
  sketch: { span: 'full', pieces: 1, floats: false, height: 66, ink: 'look' },
  phone: { height: 64, inset: 0, under: 0 },
};
