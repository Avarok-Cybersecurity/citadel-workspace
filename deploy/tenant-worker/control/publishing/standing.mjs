/**
 * Which published pages may be shown. The registry decides: an active workspace's are, a suspended
 * one's are not until it is active again, and a workspace that is gone leaves nothing behind. Its
 * own host reads the registry at each request (store.mjs `shown`); the published pages' domain
 * cannot, so it is told here: after every subscription event, and every minute for a change made
 * any other way or a call that did not arrive.
 */

/** Tells the published pages' Worker what it does not know yet. One that fails is logged, stays due and holds up no other. */
export async function settlePublishedSites(io, cfg) {
  if (cfg.publishedDomain === null) return;
  for (const { tenant_id: tenantId, slug, status } of await io.publishedPages.unsettledSites()) {
    try {
      if (status === null) {
        await io.publishIntake.forget(slug, tenantId);
        await io.publishedPages.forget(tenantId);
      } else {
        const answering = status === "active";
        await io.publishIntake.setAnswering(slug, tenantId, answering);
        await io.publishedPages.setAnswering(tenantId, answering);
      }
    } catch (e) {
      console.error(`[control] the published page of ${slug} (${status ?? "gone"}) is not settled: ${e?.stack ?? e}`);
    }
  }
}
