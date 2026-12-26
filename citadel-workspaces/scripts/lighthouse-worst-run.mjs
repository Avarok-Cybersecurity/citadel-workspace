/**
 * Which run a rule-check category (accessibility, seo, best-practices) is judged on: the worst one
 * Lighthouse actually measured.
 *
 * Worst, because a rule check that disagrees between runs is a finding. Measured, because one audit
 * in seo is not a rule over the page: robots-txt fetches /robots.txt on the side with a fixed 2 s
 * budget (lighthouse/core/gather/fetcher.js), and on a loaded runner that fetch times out. The audit
 * then scores 0 with "unable to download" and nothing else, which judged seo on the runner's load:
 * merge-queue run 50360246429 failed at 92 on a robots.txt every other run had passed.
 *
 * A run whose fetch never completed is set aside only while another run measured the category; if
 * none did, the worst run is still judged, so an unreachable robots.txt fails rather than passes
 * unmeasured. A file that downloaded and is invalid (table rows) or a server error (displayValue)
 * is a finding and counts.
 *
 * Returns an index into `runs` itself, or -1 when no run scored the category.
 */

/** Audits whose input is a timed side fetch rather than the page Lighthouse loaded. */
const SIDE_FETCHED = new Set(['robots-txt']);

function fetchNeverCompleted(lhr, key) {
  return (lhr.categories[key].auditRefs ?? []).some(({ id }) => {
    const audit = lhr.audits?.[id];
    return SIDE_FETCHED.has(id) && audit?.score === 0 && !audit.displayValue && !audit.details?.items?.length;
  });
}

/**
 * @param {ReadonlyArray<{ categories?: Record<string, { score?: number | null, auditRefs?: { id: string }[] }>, audits?: Record<string, any> }>} runs
 * @param {string} key
 * @returns {number}
 */
export function worstMeasuredRun(runs, key) {
  const scored = runs.flatMap((lhr, index) => (typeof lhr.categories?.[key]?.score === 'number' ? [index] : []));
  const measured = scored.filter((index) => !fetchNeverCompleted(runs[index], key));
  const pool = measured.length > 0 ? measured : scored;
  return pool.reduce((worst, index) => (worst === -1 || runs[index].categories[key].score < runs[worst].categories[key].score ? index : worst), -1);
}
