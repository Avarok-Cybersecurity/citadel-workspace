/**
 * Our own TURN servers, from the configuration: TURN_POOL (wrangler.toml) is a JSON array of
 * `{"id", "host"}`, and each server's shared secret is the Worker secret TURN_SECRET_<ID>. An empty
 * array is a deployment without its own relays. A malformed list is refused whole, as every
 * malformed var is: a relay half-described must not be half-used.
 *
 * What a member's app calls a server (`label`, `region`, `country`) is read from
 * deploy/turn/inventory.json and nowhere else; a listed id the inventory does not name is refused
 * with the rest.
 */
import inventory from "../../../turn/inventory.json" with { type: "json" };

const ID = /^[a-z0-9]{1,20}$/;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const SECRET = /^[0-9a-f]{64}$/;

export const secretName = (id) => `TURN_SECRET_${id.toUpperCase()}`;

/** The entries of TURN_POOL, or an error naming what is wrong. */
export function parsePool(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    throw new Error("TURN_POOL is not JSON");
  }
  if (!Array.isArray(list)) throw new Error("TURN_POOL is a JSON array");
  for (const entry of list) {
    const keys = Object.keys(entry ?? {}).sort().join();
    if (keys !== "host,id" || !ID.test(entry.id) || !HOST.test(entry.host)) {
      throw new Error(`TURN_POOL: ${JSON.stringify(entry)} is not {"id": a-z0-9, "host": a host name}`);
    }
  }
  for (const key of ["id", "host"]) {
    if (new Set(list.map((e) => e[key])).size !== list.length) throw new Error(`TURN_POOL: two entries share a ${key}`);
  }
  return list.map((entry) => ({ ...entry, ...identityOf(entry.id) }));
}

/** At most this long, in characters: shown on a chip, never a host or an address. */
const SHOWN = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,39}$/;
/** ISO 3166-1 alpha-2: the app draws the flag from exactly these two letters. */
const COUNTRY = /^[A-Z]{2}$/;

/** `{label, region, country, priority}` of the inventory's server `id`, or an error naming what is missing. */
export function identityOf(id, servers = inventory.servers) {
  const server = servers.find((s) => s.id === id);
  if (!server) throw new Error(`TURN_POOL: ${id} is not a server of deploy/turn/inventory.json`);
  const { label, region, country, priority } = server;
  if (!SHOWN.test(label ?? "") || !SHOWN.test(region ?? "")) {
    throw new Error(`inventory.json: ${id} needs a label and a region (letters, digits, spaces; at most 40)`);
  }
  // Every server we run is somewhere known: a missing country is refused, never guessed.
  if (!COUNTRY.test(country ?? "")) throw new Error(`inventory.json: ${id} needs a country (ISO 3166-1 alpha-2, e.g. US)`);
  if (!Number.isInteger(priority) || priority < 0 || priority > 255) throw new Error(`inventory.json: ${id} needs a priority from 0 to 255`);
  return { label, region, country, priority };
}

/**
 * The servers this Worker can mint for: `[{id, host, label, region, country, priority, secret}]`. deploy.sh refuses to deploy while a
 * listed server's secret is missing; if one is missing or malformed anyway, that server is left
 * out and said so, since credentials made without its secret would fail every call.
 */
export function turnPool(env) {
  if (typeof env.TURN_POOL !== "string") throw new Error("TURN_POOL is not set (it may be [])");
  return parsePool(env.TURN_POOL).flatMap(({ id, host, label, region, country, priority }) => {
    const secret = env[secretName(id)];
    if (typeof secret === "string" && SECRET.test(secret.trim())) return [{ id, host, label, region, country, priority, secret: secret.trim() }];
    console.error(`[turn] ${secretName(id)} is ${secret ? "not 64 lowercase hex characters" : "not set"}: ${id} is not offered`);
    return [];
  });
}
