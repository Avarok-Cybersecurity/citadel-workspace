/**
 * What the Lighthouse gate prints under an audit that fell short. Lighthouse 12's insight audits
 * (document-latency-insight, lcp-discovery-insight) carry `details.items` as a checklist RECORD,
 * not an array; iterating it as an array threw "object is not iterable" and failed a gate whose
 * every score had passed.
 */

import { describe, it, expect } from 'vitest';
// @ts-expect-error — plain .mjs helper shared with the CI script, no types.
import { auditItemLines } from '../lighthouse-items.mjs';

describe('the lines printed under an audit short of full marks', () => {
  it('names each failed check of a checklist, and not the ones that passed', () => {
    const details = {
      type: 'checklist',
      items: {
        noRedirects: { label: 'Avoids redirects', value: true },
        serverResponseIsFast: { label: 'Server responds quickly', value: false },
        usesCompression: { label: 'Applies text compression', value: false },
      },
    };
    expect(auditItemLines(details)).toEqual([
      'failed: Server responds quickly',
      'failed: Applies text compression',
    ]);
  });

  it('still prints the snippet, explanation, message and location of table items', () => {
    const details = {
      type: 'table',
      items: [
        { node: { snippet: '<img src="a.png">', explanation: 'no alt' } },
        { description: 'Uncaught TypeError', sourceLocation: { url: 'https://x/a.js' } },
        { source: { snippet: '<a>' }, scriptUrl: 'https://x/b.js' },
      ],
    };
    expect(auditItemLines(details)).toEqual([
      '<img src="a.png">',
      'why: no alt',
      'Uncaught TypeError',
      'at: https://x/a.js',
      '<a>',
      'at: https://x/b.js',
    ]);
  });

  it('prints nothing for an audit without items, or with a shape it does not know', () => {
    expect(auditItemLines(undefined)).toEqual([]);
    expect(auditItemLines({ type: 'opportunity' })).toEqual([]);
    expect(auditItemLines({ type: 'debugdata', items: 'text' })).toEqual([]);
  });
});
