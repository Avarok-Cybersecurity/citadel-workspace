/**
 * The relays that run the WebTransport edge, as the Worker reads them from deploy/turn/inventory.json:
 * which ones (`webtransport: true`) and the URLs a member is given for one. The edge's host name is
 * deploy/turn/wt-host.mjs's, the one function the relay's own setup uses too.
 */
import inventory from "../../../turn/inventory.json" with { type: "json" };
import { wtHost } from "../../../turn/wt-host.mjs";

export { inventory };

/** The servers of `servers` that run the edge; `webtransport` is a boolean on every server. */
export function webTransportServers(servers = inventory.servers) {
  for (const s of servers) {
    if (typeof s.webtransport !== "boolean") throw new Error(`inventory.json: ${s.id} needs webtransport (true or false)`);
  }
  return servers.filter((s) => s.webtransport);
}

/** A session through `id`'s edge to tenant `slug`, and the URL its edge is measured at. */
export const wtSessionUrl = (id, slug, inv = inventory) => `https://${wtHost(inv, id)}/t/${slug}`;
export const wtProbeUrl = (id, inv = inventory) => `https://${wtHost(inv, id)}/probe`;

/**
 * The tenant socket the edges dial for `slug` (`wt_upstream`, `{org}` filled in). A route is only
 * given where this is the tenant's own socket on this deployment: an edge relays to one domain.
 */
export function wtUpstream(slug, inv = inventory) {
  const template = inv.wt_upstream ?? "";
  if (!template.startsWith("wss://") || template.split("{org}").length !== 2) throw new Error("inventory: wt_upstream is a wss:// URL naming {org} once");
  return template.replace("{org}", slug);
}

/** What the page's connect-src names for the edges: every relay's, as one wildcard under wt_domain, or "" when off. */
export const wtEdgeOrigins = (enabled, inv = inventory) => (enabled ? `https://*.${inv.wt_domain}` : "");
