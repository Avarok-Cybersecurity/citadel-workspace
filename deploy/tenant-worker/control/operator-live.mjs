/**
 * "Fetch new" for the operator dashboard: every active tenant's object asked now, through the
 * objectStats RPC (control/object-stats.mjs), and the answer reduced to counts field by field.
 * The stats carry more than the dashboard may show (each open connection's own counters, the
 * claim code's fingerprint, the display name); none of it leaves this file.
 */

/** The counts the dashboard shows from one object's stats. */
export function liveCounts(stats) {
  const usage = stats.usage;
  return {
    running: stats.running === true,
    connections_now: usage.connections,
    accounts: stats.stored?.citadel_cnacs?.rows ?? 0,
    peak_connections: usage.peak_connections,
    active_seconds: usage.active_seconds,
  };
}

/** Each active tenant's live counts; an object that fails to answer is listed as not reached. */
export async function fetchLive(io, nowMs) {
  const rows = (await io.store.active()).sort((a, b) => a.slug.localeCompare(b.slug));
  const workspaces = await Promise.all(
    rows.map(async ({ slug }) => {
      try {
        return { workspace: slug, reached: true, ...liveCounts(await io.tenant(slug).stats()) };
      } catch (e) {
        console.warn(`[operator] ${slug}: its object did not answer the live fetch (${e?.message ?? e})`);
        return { workspace: slug, reached: false };
      }
    }),
  );
  return { fetched_at_ms: nowMs, workspaces };
}
