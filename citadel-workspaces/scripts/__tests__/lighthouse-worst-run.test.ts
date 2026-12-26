/**
 * The rule-check categories are judged on the worst run Lighthouse actually measured.
 *
 * robots-txt is not a rule over the page: Lighthouse fetches /robots.txt on the side with a fixed
 * 2 s budget, and on a loaded runner that fetch times out. The audit then scores 0 with "unable to
 * download", and judging seo on the worst run turned one slow fetch into a red merge queue
 * (run 50360246429). A robots.txt that downloaded and is invalid is a finding and still fails.
 */

import { describe, it, expect } from 'vitest';
// @ts-expect-error — plain .mjs helper shared with the CI script, no types.
import { worstMeasuredRun } from '../lighthouse-worst-run.mjs';

interface Audit {
  id: string;
  score: number | null;
  displayValue?: string;
  details?: { items: unknown[] };
}

const valid: Audit = { id: 'robots-txt', score: 1 };
const undownloaded: Audit = { id: 'robots-txt', score: 0 };
const http500: Audit = { id: 'robots-txt', score: 0, displayValue: 'Request for robots.txt returned HTTP status: 500' };
const invalid: Audit = { id: 'robots-txt', score: 0, details: { items: [{ index: '1', line: '<!doctype html>', message: 'Syntax not understood' }] } };

const run = (seo: number | null, robots: Audit) => ({
  categories: { seo: { score: seo, auditRefs: [{ id: 'robots-txt' }, { id: 'meta-description' }] } },
  audits: { 'robots-txt': robots, 'meta-description': { id: 'meta-description', score: 1 } },
});

describe('worstMeasuredRun', () => {
  it('does not judge seo on a run whose robots.txt fetch never completed', () => {
    expect(worstMeasuredRun([run(1, valid), run(0.92, undownloaded), run(1, valid)], 'seo')).toBe(0);
  });

  it('still fails on a robots.txt that downloaded and is invalid', () => {
    expect(worstMeasuredRun([run(1, valid), run(0.92, invalid), run(1, valid)], 'seo')).toBe(1);
  });

  it('still fails on a server error for robots.txt', () => {
    expect(worstMeasuredRun([run(1, valid), run(0.92, http500)], 'seo')).toBe(1);
  });

  it('judges the worst run when no run measured robots.txt, so an unreachable file still fails', () => {
    expect(worstMeasuredRun([run(0.92, undownloaded), run(0.83, undownloaded)], 'seo')).toBe(1);
  });

  it('takes the worst of the measured runs', () => {
    expect(worstMeasuredRun([run(0.9, valid), run(0.5, undownloaded), run(0.8, valid)], 'seo')).toBe(2);
  });

  it('skips a run with no score and reports none when nothing scored', () => {
    expect(worstMeasuredRun([run(null, valid), run(0.9, valid)], 'seo')).toBe(1);
    expect(worstMeasuredRun([run(null, valid)], 'seo')).toBe(-1);
  });
});
