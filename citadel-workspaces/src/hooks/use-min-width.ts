import { useMediaQuery } from './use-media-query';

/** Whether the window is at least `px` wide, kept current as it is resized. */
export function useMinWidth(px: number): boolean {
  return useMediaQuery(`(min-width: ${px}px)`);
}
