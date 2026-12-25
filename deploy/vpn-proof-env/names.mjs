/**
 * What the VPN proof environment may be called: the one place its names live. Everything that
 * makes or removes something on Cloudflare goes through guard.mjs, which refuses any other name.
 *
 * It is a third copy of the hosted Worker beside production and staging, up for a few hours
 * (.github/workflows/vpn-proof-env.yml). It has its own Worker, Durable Objects and D1. It borrows staging's wildcard DNS
 * record and certificate, and nothing else of staging's.
 */
import { readFileSync } from "node:fs";

export const TARGET = "vpn-proof";

/** What production or staging is called, from its profile: `{apex, account, worker, d1, d1Id}`. */
function deployment(name) {
  const text = readFileSync(new URL(`../profiles/${name}.toml`, import.meta.url), "utf8");
  const apex = /^apex = "([^"]+)"$/m.exec(text)?.[1];
  const m = /^\[ports\.deploy\]\n(?:(?!\[).*\n)*?params = \{ account_id = "([0-9a-f]{32})", compute = "([^"]+)", control_db = "([^"]+)", control_db_id = "([0-9a-f-]{36})" \}$/m.exec(text);
  if (!apex || !m) throw new Error(`deploy/profiles/${name}.toml does not name ${name}'s apex, account, Worker and database`);
  return { apex, account: m[1], worker: m[2], d1: m[3], d1Id: m[4] };
}
const production = deployment("production"), staging = deployment("staging");
if (production.account !== staging.account) throw new Error("production and staging are not in one Cloudflare account");

export const ACCOUNT_ID = production.account;
export const ZONE_NAME = "avarok.net";

export const WORKER = "citadel-tenant-vpn-proof";
export const D1 = "citadel-control-vpn-proof";
export const CLASSES = Object.freeze(["WorkspaceServerV2", "PairingShard"]);
/** The Durable Object migration that made CLASSES, and the one that deletes them with their data. */
export const MIGRATION = "vpn-proof-v1";
export const MIGRATION_GONE = "vpn-proof-gone";

const STAGING_APEX = staging.apex;
export const STAGING_SLUG_API = `https://${STAGING_APEX}/api/slug/`;
const LABEL = /^vpnproof-[0-9a-f]{12}$/;

export const labelOf = (hex) => `vpnproof-${hex}`;
export const hostOf = (label) => `${label}.${STAGING_APEX}`;
export const isHost = (host) => {
  const [label, ...rest] = String(host).split(".");
  return LABEL.test(label) && rest.join(".") === STAGING_APEX;
};
export const routeOf = (host) => `${host}/*`;
export const isRoute = (pattern) => typeof pattern === "string" && pattern.endsWith("/*") && isHost(pattern.slice(0, -2));

/** What must still be there after a delete: a listing without these is not a listing of our account. */
export const OTHERS = Object.freeze({
  worker: [production.worker, staging.worker],
  d1: [production.d1, staging.d1],
  route: [`${production.apex}/*`, `*.${staging.apex}/*`],
  namespace: [`${production.worker}_WorkspaceServerV2`],
});
/** Production's and staging's database ids: wrangler goes by the id, so none of these is ever bound. */
export const OTHER_D1_IDS = Object.freeze([production.d1Id, staging.d1Id]);

/** Whether `name` is one this environment may make or remove, by kind of resource. */
export function isOurs(kind, name) {
  if (kind === "worker") return name === WORKER;
  if (kind === "d1") return name === D1;
  if (kind === "route") return isRoute(name);
  if (kind === "namespace") return CLASSES.some((c) => name === `${WORKER}_${c}`);
  return false;
}

/**
 * The unattended delete starts at the first scheduled run after DUE_HOURS, to be done by
 * LIMIT_HOURS. GitHub starts this repository's schedules hours late (a 15-minute one ran 4.6 hours
 * apart at the median and 19.9 at worst), so half the limit is left for that.
 */
export const DUE_HOURS = 12;
export const LIMIT_HOURS = 24;
