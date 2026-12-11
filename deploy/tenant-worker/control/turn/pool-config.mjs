/**
 * Our own TURN servers, from the configuration: TURN_POOL (wrangler.toml) is a JSON array of
 * `{"id", "host"}`, and each server's shared secret is the Worker secret TURN_SECRET_<ID>. An empty
 * array is a deployment without its own relays. A malformed list is refused whole, as every
 * malformed var is: a relay half-described must not be half-used.
 */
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
  return list;
}

/**
 * The servers this Worker can mint for: `[{id, host, secret}]`. deploy.sh refuses to deploy while a
 * listed server's secret is missing; if one is missing or malformed anyway, that server is left
 * out and said so, since credentials made without its secret would fail every call.
 */
export function turnPool(env) {
  if (typeof env.TURN_POOL !== "string") throw new Error("TURN_POOL is not set (it may be [])");
  return parsePool(env.TURN_POOL).flatMap(({ id, host }) => {
    const secret = env[secretName(id)];
    if (typeof secret === "string" && SECRET.test(secret.trim())) return [{ id, host, secret: secret.trim() }];
    console.error(`[turn] ${secretName(id)} is ${secret ? "not 64 lowercase hex characters" : "not set"}: ${id} is not offered`);
    return [];
  });
}
