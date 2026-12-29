/**
 * What keeps published pages off the workspaces' origin, as rules over the two configurations
 * wrangler would deploy: the workspaces' Worker W (wrangler.toml) and the published pages' Worker P
 * (publish-worker/wrangler.toml). Pure: check-publish-separation.mjs reads the files, deploy.sh
 * runs that before a deploy, and test/publish-separation.test.mjs holds both deployments to it.
 *
 *   - W can hand a page to P and cannot get one back: its only binding to P is the PublishIntake
 *     entrypoint, which has no method that returns a page.
 *   - P holds published pages and nothing else: no binding of W's, no secret, no asset store.
 *   - P's domain is another registrable domain than W's, and no part of W's trust names it.
 *   - Both say the same domain, and what goes with it (route, binding) is there exactly when it is.
 */

export const INTAKE = Object.freeze({ binding: "PUBLISHED", entrypoint: "PublishIntake" });
const P_CLASS = "PublishedSite";

/** Settings of a Worker's configuration that give it something of another's, or of the account's. */
const RESOURCE_KEYS = ["d1_databases", "kv_namespaces", "r2_buckets", "services", "queues", "hyperdrive", "vectorize", "dispatch_namespaces",
  "analytics_engine_datasets", "mtls_certificates", "secrets_store_secrets", "workflows", "pipelines", "send_email", "vpc_services", "ratelimits"];

const listed = (value) => (Array.isArray(value) ? value : Object.values(value ?? {}).find(Array.isArray) ?? []);
const under = (host, domain) => host === domain || host.endsWith(`.${domain}`);
const hostOf = (pattern) => pattern.replace(/^\*\./, "").split("/")[0];

/** Problems, in words; empty when the two may be deployed. `related` is the related-origins list of W's site. */
export function separationProblems(w, p, related) {
  const problems = [];
  const domain = w.vars?.PUBLISHED_DOMAIN;
  if (typeof domain !== "string") return ["the workspaces' Worker does not say PUBLISHED_DOMAIN"];
  if (p.vars?.PUBLISHED_DOMAIN !== domain) problems.push(`the Workers name different PUBLISHED_DOMAINs: ${JSON.stringify(domain)} and ${JSON.stringify(p.vars?.PUBLISHED_DOMAIN)}`);
  if (p.vars?.WORKSPACE_DOMAIN !== w.vars.CONTROL_HOST) problems.push("the published pages' WORKSPACE_DOMAIN is not the workspaces' CONTROL_HOST");
  problems.push(...bindingProblems(w, p, domain), ...holdingProblems(w, p), ...domainProblems(w, p, domain, related));
  return problems;
}

function bindingProblems(w, p, domain) {
  const toP = listed(w.services).filter((s) => s.service === p.name || s.binding === INTAKE.binding);
  if (domain === "") return toP.length ? [`PUBLISHED_DOMAIN is empty, but the workspaces' Worker is bound to ${p.name}`] : [];
  const right = toP.length === 1 && toP[0].service === p.name && toP[0].binding === INTAKE.binding && toP[0].entrypoint === INTAKE.entrypoint;
  return right ? [] : [`the workspaces' Worker needs one binding to ${p.name}: ${INTAKE.binding}, entrypoint ${INTAKE.entrypoint} (it has ${JSON.stringify(toP)})`];
}

function holdingProblems(w, p) {
  const problems = [];
  for (const { name, class_name, script_name } of listed(w.durable_objects?.bindings)) {
    if (class_name === P_CLASS || script_name !== undefined) problems.push(`the workspaces' Worker's object binding ${name} reaches ${script_name ?? class_name}`);
  }
  const objects = listed(p.durable_objects?.bindings);
  if (objects.length !== 1 || objects[0].class_name !== P_CLASS || objects[0].script_name !== undefined) {
    problems.push(`the published pages' Worker binds one object class, its own ${P_CLASS} (it has ${JSON.stringify(objects)})`);
  }
  for (const key of RESOURCE_KEYS) {
    if (listed(p[key]).length) problems.push(`the published pages' Worker binds ${key}; it holds published pages and nothing else`);
  }
  if (p.assets) problems.push("the published pages' Worker serves assets; it holds published pages and nothing else");
  const known = ["PUBLISHED_DOMAIN", "WORKSPACE_DOMAIN", "INDEXABLE"];
  const extra = Object.keys(p.vars ?? {}).filter((name) => !known.includes(name));
  if (extra.length) problems.push(`the published pages' Worker is given ${extra.join(", ")}`);
  if (p.workers_dev !== false || p.preview_urls !== false) problems.push("the published pages' Worker answers on workers.dev too; only its own domain is checked here");
  return problems;
}

function domainProblems(w, p, domain, related) {
  const problems = [];
  const routes = listed(p.routes);
  if (domain === "") return routes.length ? ["PUBLISHED_DOMAIN is empty, but the published pages' Worker has a route"] : [];
  if (routes.length !== 1 || routes[0].pattern !== `*.${domain}/*`) problems.push(`the published pages' Worker's one route is *.${domain}/* (it has ${JSON.stringify(routes.map((r) => r.pattern))})`);
  const zones = listed(w.routes).map((r) => r.zone_name);
  const theirs = [w.vars.CONTROL_HOST, ...zones, ...listed(w.routes).map((r) => hostOf(r.pattern))];
  if (theirs.some((host) => under(domain, host) || under(host, domain))) problems.push(`${domain} shares a site with the workspaces (${[...new Set(theirs)].join(", ")})`);
  if (routes.some((r) => zones.includes(r.zone_name))) problems.push("the published pages' route is on the workspaces' zone");
  const trusted = [...String(w.vars.ALLOWED_ORIGINS).split(","), w.vars.PUBLIC_ORIGIN, ...related].map((o) => new URL(o.trim()).hostname);
  for (const host of trusted.filter((h) => under(h, domain))) problems.push(`${host} is a published page's origin, and the workspaces trust it`);
  return problems;
}
