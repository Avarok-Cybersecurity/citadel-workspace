/**
 * Where the Calendar beside the page is drawn. From SIDE_COLUMN_MIN_PX up it is a column to the
 * right of the page, always there unless put away: at 1280px a 400px column leaves the page about
 * 600px beside a 280px sidebar, as much as a tablet gives it. Narrower, the page needs the width,
 * so the Calendar is one tap away in the top bar and opens over the page in a sheet.
 */
export const SIDE_COLUMN_MIN_PX: number = 1280;

export type SideShown = 'column' | 'sheet' | 'none';

export function sideShown(wide: boolean, putAway: boolean, fullWidthPages: number): SideShown {
  if (fullWidthPages > 0) return 'none';
  if (!wide) return 'sheet';
  return putAway ? 'none' : 'column';
}
