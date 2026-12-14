/**
 * Finds a limit written at a display's frame boundary, in a gate's source. Pure.
 *
 * A measured frame time jitters around its vsync, so a bare limit within that jitter of a frame
 * period (16.8 ms beside 60 Hz's 16.67) is decided by the jitter: check:cdoc-scroll-perf held
 * one and failed a merge-queue run that dropped 0.5% of its frames. lib/frame-budget.mjs is the
 * one place a frame time becomes a verdict; a gate uses it and writes no such number.
 */
import { JITTER_MS, framePeriodMs } from './frame-budget.mjs';

/** Display rates a runner or a developer's screen has. */
const PERIODS = [30, 60, 90, 120, 144].map((hz) => ({ hz, ms: framePeriodMs(hz) }));

/** The line names a time: `MAX_P95_MS`, `ms`, `frameMs`, a p95, a frame, a duration or a delta. */
const SPEAKS_OF_TIME = /_MS\b|[a-z0-9]Ms\b|\bms\b|\bp\d\d\b|frame|duration|delta|elapsed/i;
const KEPT_OR_COMPARED = /\b(const|let|var)\b|[<>]=?|[^=!<>]=[^=>]/;

/** Comments and the text inside string, template and regex-free literals, blanked: only code is judged. */
export function codeOnly(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, lead) => lead + ' '.repeat(m.length - lead.length))
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, (m) => m.replace(/[^\n]/g, ' '));
}

/**
 * @param {string} source a gate's source
 * @returns {{ line: number, text: string, why: string }[]} each limit at a frame boundary
 */
export function frameBoundaryLimits(source) {
  const found = [];
  const original = source.split('\n');
  codeOnly(source).split('\n').forEach((code, index) => {
    const at = (why) => found.push({ line: index + 1, text: original[index].trim(), why });
    // A frame period worked out by hand and kept or compared: the jitter rule does not come with
    // it. (One handed straight to a timer paces a source; it is not a limit.)
    const period = code.match(/\b1000\s*\/\s*(\d+)\b/);
    if (period !== null && PERIODS.some((p) => p.hz === Number(period[1])) && KEPT_OR_COMPARED.test(code)) {
      at(`works out a ${period[1]} Hz frame itself; take framePeriodMs and the verdict from lib/frame-budget.mjs`);
      return;
    }
    // A fractional number of milliseconds within the jitter of a frame period.
    if (!SPEAKS_OF_TIME.test(code)) return;
    for (const literal of code.matchAll(/(?<![\w.])\d+\.\d+(?![\w.])/g)) {
      const value = Number(literal[0]);
      const near = PERIODS.find((p) => Math.abs(value - p.ms) <= JITTER_MS);
      if (near !== undefined) {
        at(`${literal[0]} is within ${JITTER_MS} ms of one frame at ${near.hz} Hz (${near.ms.toFixed(2)} ms): jitter around the vsync would decide it; judge frames with lib/frame-budget.mjs`);
        return;
      }
    }
  });
  return found;
}
