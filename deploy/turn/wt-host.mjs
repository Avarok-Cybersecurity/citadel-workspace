/**
 * The name a relay's WebTransport edge answers at: `<id>.<wt_domain>`. Decided here and nowhere
 * else; deploy/turn renders the edge's settings and certificate request from it, and the tenant
 * Worker builds the route it gives members from it. No imports, so the Worker can bundle it.
 */
const LABEL = /^[a-z0-9]+$/;
const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** `inventory`'s server `id` with its edge's host name, or an error naming what is wrong. */
export function wtHost(inventory, id) {
  if (!DOMAIN.test(inventory.wt_domain ?? "")) throw new Error("inventory: wt_domain is a domain name");
  if (!LABEL.test(id ?? "")) throw new Error(`inventory: ${JSON.stringify(id)} is not an id`);
  return `${id}.${inventory.wt_domain}`;
}
