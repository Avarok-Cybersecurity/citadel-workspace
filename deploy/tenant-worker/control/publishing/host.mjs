/**
 * What the workspace server's node may do outside itself for its published pages (server-wasm
 * publishing.rs, kernel `deployment::DeployIo`): its OWN workspace's, whatever the node passes.
 * The page goes to the published pages' Worker through `intake` (its PublishIntake), its title and
 * description to the registry, for the shell on the workspace's host.
 *
 * The page is put up before the shell knows of it, and the shell forgets it before it comes down,
 * so a failure between the two never leaves a shell around nothing. Which workspace it is goes
 * with every call: a name can pass to another one, and a page never does (standing.mjs).
 */
import { publishedOrigin } from "./config.mjs";

export function publishedHost({ domain, intake, store, tenant, nowMs }) {
  if (domain !== null && !intake) throw new Error("PUBLISHED_DOMAIN is set, but the PUBLISHED binding is not");
  const own = () => {
    const { slug, tenantId, host } = tenant();
    if (slug === null || tenantId === null) throw new Error("this object does not know its workspace yet");
    return { slug, tenantId, host };
  };
  return {
    /** `{page, direct}` as JSON, or null when this deployment has nowhere to publish to. */
    publishedAddresses(path) {
      if (domain === null) return null;
      const { slug, host } = own();
      return JSON.stringify({ page: `https://${host}${path}`, direct: `${publishedOrigin(domain, slug)}${path}` });
    },

    async publishPlace(path, placementJson) {
      const { slug, tenantId } = own();
      const placement = JSON.parse(placementJson);
      await store.openSite(tenantId);
      await intake.place(slug, tenantId, path, placement);
      await store.put(tenantId, path, placement, Math.floor(nowMs() / 1000));
    },

    /** `{release}`: the one up in both places, null for none in either, or both named when they differ. */
    async publishedRelease(path) {
      const { slug, tenantId } = own();
      const [up, known] = await Promise.all([intake.live(slug, tenantId, path), store.releaseAt(tenantId, path)]);
      return { release: up === known ? up : `${up} / ${known}` };
    },

    async publishRemove(path) {
      const { slug, tenantId } = own();
      await store.remove(tenantId, path);
      await intake.remove(slug, tenantId, path);
    },
  };
}
