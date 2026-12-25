/**
 * The one gate in front of Cloudflare. Every request and every wrangler command passes `allowed`
 * before it is sent (or printed, in a dry run); anything that is not on the short list below,
 * with this environment's own names in it, throws. Pure.
 */
import { ACCOUNT_ID, D1, isRoute, OTHER_D1_IDS, TARGET, WORKER } from "./names.mjs";

const ACCOUNT = `/accounts/${ACCOUNT_ID}`;
const ID = "[0-9a-f-]{32,36}";
const lastOf = (path) => path.split("/").at(-1);
const re = (text) => new RegExp(`^${text}$`);

const READS = [
  re(`/zones\\?name=avarok\\.net`),
  re(`/zones/${ID}/workers/routes`),
  re(`${ACCOUNT}/workers/scripts`),
  re(`${ACCOUNT}/workers/durable_objects/namespaces\\?per_page=\\d+&page=\\d+`),
  re(`${ACCOUNT}/d1/database\\?per_page=\\d+&page=\\d+`),
  re(`${ACCOUNT}/subscriptions`),
];

/** Writes: the method, the path, and what the body must say. */
const WRITES = [
  ["POST", re(`${ACCOUNT}/d1/database`), (b) => b?.name === D1],
  ["DELETE", re(`${ACCOUNT}/d1/database/${ID}`), (b, about, path) => about?.kind === "d1" && about.name === D1 && about.id === lastOf(path)],
  ["POST", re(`/zones/${ID}/workers/routes`), (b) => b?.script === WORKER && isRoute(b?.pattern)],
  ["DELETE", re(`/zones/${ID}/workers/routes/${ID}`), (b, about, path) => about?.kind === "route" && isRoute(about.name) && about.id === lastOf(path)],
  ["PUT", re(`${ACCOUNT}/workers/scripts/${WORKER}`), (b) => b?.stub === true],
  ["DELETE", re(`${ACCOUNT}/workers/scripts/${WORKER}\\?force=true`), () => true],
  // GraphQL is a POST that only asks: a query, never a mutation.
  ["POST", re("/graphql"), (b) => /^\s*query\b/.test(b?.query ?? "") && !/\bmutation\b/.test(b.query)],
];

export function requireTarget(target) {
  if (target !== TARGET) throw new Error(`refused: --target ${TARGET} is required (given ${JSON.stringify(target)}); there is no default`);
}

/** Throws unless `{method, path, body, about}` is a request this environment may make. */
export function allowedRequest(target, { method, path, body, about }) {
  requireTarget(target);
  const ok = method === "GET"
    ? READS.some((r) => r.test(path))
    : WRITES.some(([m, r, says]) => m === method && r.test(path) && says(body, about, path) === true);
  if (!ok) throw new Error(`refused: ${method} ${path}${about ? ` (${about.kind} ${JSON.stringify(about.name)})` : ""} is not one of the VPN proof environment's requests`);
}

const KEYS = new Set(["name", "account_id", "main", "compatibility_date", "workers_dev", "preview_urls", "assets", "durable_objects", "migrations", "d1_databases", "vars"]);

/**
 * Throws unless `config` is the proof's own wrangler configuration: its names, no environments, no
 * routes (those are made by a request whose id is recorded), no cron, no public dev address,
 * nothing else bound, and the database just recorded as made, `d1Id`: wrangler goes by its id.
 */
export function allowedConfig(config, d1Id) {
  const bad = (why) => { throw new Error(`refused: the wrangler configuration ${why}`); };
  if (config?.name !== WORKER) bad(`names the Worker ${JSON.stringify(config?.name)}, not ${WORKER}`);
  if (config.account_id !== ACCOUNT_ID) bad("names another account");
  const other = Object.keys(config).filter((k) => !KEYS.has(k));
  if ("env" in config) bad("has environments, so a command could mean another deployment");
  if (other.length) bad(`has ${other.join(", ")}`);
  if (config.vars?.DEPLOYMENT !== "staging") bad(`says DEPLOYMENT=${JSON.stringify(config.vars?.DEPLOYMENT)}`);
  if (config.workers_dev !== false || config.preview_urls !== false) bad("would serve on workers.dev");
  const dbs = config.d1_databases ?? [];
  if (dbs.length !== 1 || dbs[0].database_name !== D1 || !re(ID).test(dbs[0].database_id ?? "")) bad(`does not bind only ${D1}`);
  if (OTHER_D1_IDS.includes(dbs[0].database_id)) bad("binds production's or staging's database");
  if (dbs[0].database_id !== d1Id) bad(`binds the database ${dbs[0].database_id}, not the one recorded as made (${d1Id})`);
  for (const b of config.durable_objects?.bindings ?? []) if ("script_name" in b) bad("binds another Worker's Durable Objects");
}

const COMMANDS = [
  (a, file) => [a.length === 7, "d1", "migrations", "apply", D1, "--remote", "--config", file],
  (a, file) => [a.length === 5 && a[4].length > 0, "deploy", "--config", file, "--secrets-file"],
];

/** Throws unless `args` is one of the two wrangler commands, with the checked `config` in `file`. */
export function allowedCommand(target, args, { file, config, d1Id }) {
  requireTarget(target);
  allowedConfig(config, d1Id);
  const ok = COMMANDS.some((c) => {
    const [extra, ...want] = c(args, file);
    return extra && want.every((w, i) => args[i] === w);
  });
  if (!ok) throw new Error(`refused: wrangler ${args.join(" ")} is not one of the VPN proof environment's commands`);
}
