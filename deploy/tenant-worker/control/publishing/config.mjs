/**
 * Where published pages run (wrangler.toml PUBLISHED_DOMAIN): a domain that is not the workspaces',
 * or null when it is "" and nothing can be published. Pure.
 */
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export function publishedDomain(env) {
  const value = env.PUBLISHED_DOMAIN;
  if (value === "") return null;
  if (value === undefined || !HOST.test(value)) throw new Error(`PUBLISHED_DOMAIN is a host name, or "" for none, not ${JSON.stringify(value)}`);
  return value;
}

/** The origin of `slug`'s published pages. */
export const publishedOrigin = (domain, slug) => `https://${slug}.${domain}`;
