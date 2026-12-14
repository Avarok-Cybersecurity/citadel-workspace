#!/usr/bin/env node
/**
 * No gate holds a limit at a display's frame boundary.
 *
 * A frame that met its vsync reads a few tenths of a millisecond either side of the period, so a
 * bare limit there passes and fails on identical code. check:cdoc-scroll-perf compared its p95
 * with 16.8 ms (a 60 Hz frame is 16.67): three merge-queue runs of release #442 passed at "16.8"
 * and the fourth failed at "16.8 (limit 16.8)", with 0.5% of its frames dropped against a limit of
 * 5%. The rule that survives jitter (a frame is long when it MISSED its vsync) is
 * lib/frame-budget.mjs, tested there with that run's reading; this fails any gate script that
 * writes a frame period or a number beside one instead of using it.
 *
 * Tests are not gates and are not read: they build frames at a period on purpose.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frameBoundaryLimits } from './lib/frame-boundary-limits.mjs';

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
/** The verdict's own home, which states the period once for everyone. */
const OWNS_THE_RULE = join('lib', 'frame-budget.mjs');

function gateSources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : gateSources(path);
    return /\.(mjs|js|ts)$/.test(name) && !/\.test\.(mjs|js|ts)$/.test(name) ? [path] : [];
  });
}

const files = gateSources(SCRIPTS).filter((path) => relative(SCRIPTS, path) !== OWNS_THE_RULE);
const problems = files.flatMap((path) => frameBoundaryLimits(readFileSync(path, 'utf8'))
  .map((found) => `${relative(SCRIPTS, path)}:${found.line}: ${found.why}\n      ${found.text}`));

// Not vacuous: the gate that held the limit is among the files read, and it uses the rule.
const scroll = files.find((path) => relative(SCRIPTS, path) === 'check-cdoc-scroll-perf.mjs');
if (scroll === undefined || !/\bpaceVerdict\(/.test(readFileSync(scroll, 'utf8'))) {
  problems.push('check-cdoc-scroll-perf.mjs was not read, or no longer takes its verdict from lib/frame-budget.mjs (paceVerdict)');
}

if (problems.length > 0) {
  console.error('\n  Limits at a frame boundary, which jitter around the vsync would decide:\n');
  for (const problem of problems) console.error(`    ${problem}`);
  console.error('');
  process.exit(1);
}
console.log(`  ${files.length} gate source(s) hold no limit at a frame boundary  ok`);
