/**
 * Cloudflare as this environment uses it. `send` and `run` are the only two ways out, each behind
 * guard.mjs, and `transport` is what a dry run replaces (dry.mjs): everything above it is the same.
 */
import { ACCOUNT_ID, MIGRATION_GONE, CLASSES, WORKER, ZONE_NAME } from "./names.mjs";
import { allowedCommand, allowedRequest } from "./guard.mjs";

const PAGE = 100;

export class CloudflareError extends Error {
  constructor(method, path, status, errors) {
    super(`${method} ${path}: HTTP ${status} ${JSON.stringify(errors ?? [])}`);
    this.status = status;
  }
}

export function cloudflare(target, transport) {
  /** One API request, refused by the guard unless it is ours; the answer's `result`. */
  async function send(method, path, { body, about } = {}) {
    allowedRequest(target, { method, path, body, about });
    const { status, json } = await transport.request({ method, path, body });
    if (status < 200 || status > 299 || json?.success === false) throw new CloudflareError(method, path, status, json?.errors);
    return json;
  }
  const result = async (...args) => (await send(...args)).result;

  async function pages(path) {
    const all = [];
    for (let page = 1; ; page++) {
      const rows = await result("GET", `${path}?per_page=${PAGE}&page=${page}`);
      all.push(...rows);
      if (rows.length < PAGE) return all;
    }
  }

  const account = `/accounts/${ACCOUNT_ID}`;
  let zone;
  const zoneId = async () => {
    if (zone === undefined) {
      const found = (await result("GET", `/zones?name=${ZONE_NAME}`)).filter((z) => z.name === ZONE_NAME);
      if (found.length !== 1) throw new Error(`the token sees ${found.length} zones called ${ZONE_NAME}`);
      zone = found[0].id;
    }
    return zone;
  };

  /** Everything of each kind in the account and zone, as `{name, id}`. For looking, never for choosing. */
  const lists = {
    worker: async () => (await result("GET", `${account}/workers/scripts`)).map((s) => ({ name: s.id, id: s.tag, migration: s.migration_tag })),
    d1: async () => (await pages(`${account}/d1/database`)).map((d) => ({ name: d.name, id: d.uuid })),
    route: async () => (await result("GET", `/zones/${await zoneId()}/workers/routes`)).map((r) => ({ name: r.pattern, id: r.id, script: r.script })),
    namespace: async () => (await pages(`${account}/workers/durable_objects/namespaces`)).map((n) => ({ name: `${n.script}_${n.class}`, id: n.id })),
  };

  return {
    send,
    lists,
    async all() {
      const [worker, d1, route, namespace] = [await lists.worker(), await lists.d1(), await lists.route(), await lists.namespace()];
      return { worker, d1, route, namespace };
    },
    createD1: async (name) => (await result("POST", `${account}/d1/database`, { body: { name } })).uuid,
    createRoute: async (pattern) => (await result("POST", `/zones/${await zoneId()}/workers/routes`, { body: { pattern, script: WORKER } })).id,
    deleteD1: (item) => result("DELETE", `${account}/d1/database/${item.id}`, { about: item }),
    deleteRoute: async (item) => result("DELETE", `/zones/${await zoneId()}/workers/routes/${item.id}`, { about: item }),
    /** Uploads an empty Worker over ours whose migration deletes its classes and all they store. */
    emptyWorker: (item, oldTag) => result("PUT", `${account}/workers/scripts/${WORKER}`, {
      about: item, body: { stub: true, migrations: { old_tag: oldTag, new_tag: MIGRATION_GONE, deleted_classes: [...CLASSES] } },
    }),
    deleteWorker: (item) => result("DELETE", `${account}/workers/scripts/${WORKER}?force=true`, { about: item }),
    /** wrangler, for the two things it does better than the API: the migrations and the upload. */
    async wrangler(args, checked) {
      allowedCommand(target, args, checked);
      await transport.run(args);
    },
  };
}
