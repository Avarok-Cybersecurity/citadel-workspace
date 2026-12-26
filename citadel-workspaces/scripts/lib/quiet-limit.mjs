/**
 * Ends a run that has gone quiet, naming what it was in. A limit on a run's total time cannot tell a hang
 * from a longer list of checks: the UI sweep was cut off at 22 minutes with every check passing.
 */

/** Four times the slowest check's time on CI's slowest runner (54 s), and the harness's build (49 s). */
export const QUIET_MS = 4 * 60 * 1000;

/**
 * @param {{ limitMs: number, onQuiet: (doing: string) => void }} input onQuiet runs once, when `limitMs` pass with nothing heard
 * @returns {{ heard: (nowDoing: string) => void, stop: () => void }}
 */
export function watchQuiet({ limitMs, onQuiet }) {
  let timer;
  const heard = (nowDoing) => {
    clearTimeout(timer);
    timer = setTimeout(() => onQuiet(nowDoing), limitMs);
  };
  return { heard, stop: () => clearTimeout(timer) };
}

/** The onQuiet of a gate: says where it hung and fails now, since what hangs will not answer a close either. */
export function failQuiet(doing) {
  console.error(`  FAIL  nothing finished for ${QUIET_MS / 60_000} minutes, in ${doing}: a hang, not a slow run`);
  process.exit(1);
}
