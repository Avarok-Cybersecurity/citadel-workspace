// What a browser's run of numbered datagrams through a relay's `/probe` says, as pure functions
// (browser-datagrams.mjs runs the browser). docs/plans/vpn/15-webtransport-datagrams.md §15.5:
// on by default per browser only once measured, and every engine measured so far stops at 1200.

/** The fixed datagram budget every client plans on (deploy/turn/README.md "Datagrams"). */
export const BUDGET = 1200;
/** The sizes measured: below the budget, the budget, and one above it that no engine carried. */
export const SIZES = [200, 800, 1150, 1200, 1250];
export const COUNT = 400;
export const INTERVAL_MS = 10;
export const BUCKET_MS = 100;
export const EARLY_MS = 3000;
/** "Negligible": WebKit lost 3 of 1,000, all early, in one run of three; 4 of 400 is the most a
 * size at or under the budget may lose (sent but not echoed, or refused by the page). */
export const MAX_LOSS = 0.01;

const tally = (rows) => ({
  sent: rows.length,
  refused: rows.filter((r) => r.refused).length,
  echoed: rows.filter((r) => r.echoed).length,
  get lost() {
    return this.sent - this.refused - this.echoed;
  },
});

/** One session's run: `sends` is [{at (ms after ready), refused, echoed}] in send order. */
export function summarise({ size, maxDatagramSize, readyMs, sends }) {
  const buckets = Array.from({ length: EARLY_MS / BUCKET_MS }, (_, i) => tally(sends.filter((s) => s.at >= i * BUCKET_MS && s.at < (i + 1) * BUCKET_MS)));
  const early = tally(sends.filter((s) => s.at < EARLY_MS));
  const steady = tally(sends.filter((s) => s.at >= EARLY_MS));
  const all = tally(sends);
  const worst = buckets.reduce((w, b, i) => (b.lost + b.refused > w.missing ? { at: i * BUCKET_MS, missing: b.lost + b.refused, sent: b.sent } : w), { at: 0, missing: 0, sent: 0 });
  const loss = all.sent === 0 ? 1 : (all.lost + all.refused) / all.sent;
  return { size, maxDatagramSize, readyMs, sent: all.sent, echoed: all.echoed, refused: all.refused, earlyMissing: early.lost + early.refused, earlySent: early.sent, steadyMissing: steady.lost + steady.refused, steadySent: steady.sent, worst, buckets, loss };
}

/** Why a relay's runs fail the gate: a size at or under the budget lost more than MAX_LOSS, or
 * was never sent in full. Sizes above the budget are reported, never judged. */
export function failures(engine, relay, summaries) {
  const judged = summaries.filter((s) => s.size <= BUDGET);
  const missing = SIZES.filter((size) => size <= BUDGET && !judged.some((s) => s.size === size));
  return [
    ...missing.map((size) => `${engine} via ${relay}: ${size} bytes was not measured`),
    ...judged.filter((s) => s.sent < COUNT).map((s) => `${engine} via ${relay}: ${s.size} bytes: only ${s.sent} of ${COUNT} sent`),
    ...judged.filter((s) => s.loss > MAX_LOSS).map((s) => `${engine} via ${relay}: ${s.size} bytes lost ${(s.loss * 100).toFixed(1)}% (${s.sent - s.echoed} of ${s.sent}; early ${s.earlyMissing}/${s.earlySent}, steady ${s.steadyMissing}/${s.steadySent}), over ${MAX_LOSS * 100}%`),
  ];
}

const pct = (n, d) => (d === 0 ? '-' : `${((100 * n) / d).toFixed(1)}%`);

/** The job summary's rows, Markdown, one per (relay, size). */
export function table(engine, results) {
  const head = [
    `### ${engine}: ${COUNT} datagrams per size, ${INTERVAL_MS} ms apart from the moment the session is ready (no settle)`,
    '',
    '| relay | size | stated max | ready (ms) | echoed | lost 0-3 s | worst 100 ms | lost after 3 s | loss | judged |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  const rows = results.flatMap(({ relay, summaries, error }) =>
    error
      ? [`| ${relay} | - | - | - | - | - | - | - | - | FAILED: ${error.replaceAll('|', '/')} |`]
      : summaries.map((s) => {
          const judged = s.size > BUDGET ? 'reported only' : s.loss <= MAX_LOSS ? 'pass' : 'FAIL';
          const worst = s.worst.missing === 0 ? 'none' : `${s.worst.missing}/${s.worst.sent} at ${s.worst.at}-${s.worst.at + BUCKET_MS}`;
          return `| ${relay} | ${s.size} | ${s.maxDatagramSize} | ${s.readyMs} | ${s.echoed}/${s.sent} | ${s.earlyMissing}/${s.earlySent} | ${worst} | ${s.steadyMissing}/${s.steadySent} | ${pct(s.sent - s.echoed, s.sent)} | ${judged} |`;
        }),
  );
  const carried = results.every(({ summaries, error }) => !error && summaries.some((s) => s.size === BUDGET && s.loss <= MAX_LOSS));
  return [...head, ...rows, '', `${engine} ${carried ? 'carries' : 'does NOT carry'} ${BUDGET}-byte datagrams with at most ${MAX_LOSS * 100}% loss through every relay measured.`, ''].join('\n');
}
