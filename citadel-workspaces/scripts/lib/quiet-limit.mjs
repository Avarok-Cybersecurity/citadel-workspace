/**
 * Ends a run that has gone quiet, naming what it was in. A limit on a run's total time cannot tell a hang
 * from a longer list of checks: the UI sweep was cut off at 22 minutes with every check passing.
 */

/** Four times the slowest check's time on CI's slowest runner (54 s), and the harness's build (49 s). */
export const QUIET_MS = 4 * 60 * 1000;

/** How often the quiet is counted. A machine that slept loses one count, not the hours it slept. */
const COUNT_MS = 1000;

/**
 * Counts awake time: a timer for the whole limit fired the moment a laptop's lid was opened again, and
 * called the check that was running a hang.
 * @param {{ limitMs: number, onQuiet: (doing: string) => void }} input onQuiet runs once, when `limitMs` pass with nothing heard
 * @returns {{ heard: (nowDoing: string) => void, stop: () => void }}
 */
export function watchQuiet({ limitMs, onQuiet }) {
  let counter;
  const heard = (nowDoing) => {
    clearInterval(counter);
    let quietMs = 0;
    counter = setInterval(() => {
      quietMs += COUNT_MS;
      if (quietMs < limitMs) return;
      clearInterval(counter);
      onQuiet(nowDoing);
    }, COUNT_MS);
  };
  return { heard, stop: () => clearInterval(counter) };
}

/** The onQuiet of a gate: says where it hung and fails now, since what hangs will not answer a close either. */
export function failQuiet(doing) {
  console.error(`  FAIL  nothing finished for ${QUIET_MS / 60_000} minutes, in ${doing}: a hang, not a slow run`);
  process.exit(1);
}
