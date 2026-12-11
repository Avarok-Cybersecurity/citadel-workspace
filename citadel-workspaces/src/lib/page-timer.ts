/** Runs `run` after `ms`; returns what cancels it. Pure code takes this instead of calling setTimeout (SBIO). */
export type WindowTimer = (run: () => void, ms: number) => () => void;

export const PAGE_WINDOW_TIMER: WindowTimer = (run: () => void, ms: number): (() => void) => {
  const id: ReturnType<typeof setTimeout> = setTimeout(run, ms);
  return (): void => clearTimeout(id);
};
