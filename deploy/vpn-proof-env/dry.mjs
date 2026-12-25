/**
 * A dry run's ways out: each request and command is printed, in order, and answered by a small
 * stand-in account that remembers what was made, so the code above it runs exactly as it would.
 * Nothing leaves the machine and no token is read.
 */
import { ACCOUNT_ID, CLASSES, D1, hostOf, labelOf, MIGRATION, OTHERS, routeOf, WORKER, ZONE_NAME } from "./names.mjs";
import { ISSUE_TITLE, stepsByHand } from "./issue.mjs";
import { RECORD_AUTHOR, RECORD_ENVIRONMENT } from "./record.mjs";

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hex = (n) => String(n).padStart(32, "0");

const [PRODUCTION, STAGING] = OTHERS.worker;

/** An account that holds production and staging, and whatever `state` adds. */
export function standInAccount() {
  return {
    next: 1,
    worker: [{ id: PRODUCTION, tag: hex(901), migration_tag: "v3" }, { id: STAGING, tag: hex(902), migration_tag: "v3" }],
    d1: [{ name: OTHERS.d1[0], uuid: uuid(903) }, { name: OTHERS.d1[1], uuid: uuid(904) }],
    route: [{ pattern: OTHERS.route[0], id: hex(905), script: PRODUCTION }, { pattern: OTHERS.route[1], id: hex(906), script: STAGING }],
    namespace: [{ script: PRODUCTION, class: "WorkspaceServerV2", id: hex(907) }],
  };
}

/** Puts a whole proof environment into `account`, its record into `rows` and its issue into `issues`, as a create leaves them. */
export function standInEnvironment(account, rows, issues, { env = "0123456789ab", since = new Date().toISOString() } = {}) {
  const host = hostOf(labelOf(env));
  account.d1.push({ name: D1, uuid: uuid(801) });
  account.worker.push({ id: WORKER, tag: hex(802), migration_tag: MIGRATION });
  CLASSES.forEach((c, i) => account.namespace.push({ script: WORKER, class: c, id: hex(803 + i) }));
  account.route.push({ pattern: routeOf(host), id: hex(805), script: WORKER });
  const made = [["environment", host, null], ["d1", D1, uuid(801)], ["worker", WORKER, hex(802)], ...CLASSES.map((c, i) => ["namespace", `${WORKER}_${c}`, hex(803 + i)]), ["route", routeOf(host), hex(805)]];
  for (const [kind, name, id] of made) {
    rows.push({ id: rows.length + 1, environment: RECORD_ENVIRONMENT, creator: { login: RECORD_AUTHOR }, created_at: since, payload: { env, kind, name, id, state: "made" } });
  }
  issues.push({ number: issues.length + 1, state: "open", title: ISSUE_TITLE, user: { login: RECORD_AUTHOR }, body: stepsByHand(host, []) });
}

export function dryTransport(account, print) {
  const ok = (result) => ({ status: 200, json: { success: true, result } });
  const refuse = (status, message) => ({ status, json: { success: false, errors: [{ message }] } });
  const drop = (kind, idKey, id) => {
    const at = account[kind].findIndex((r) => r[idKey] === id);
    if (at < 0) return refuse(404, "not found");
    account[kind].splice(at, 1);
    return ok(null);
  };
  const dropNamespaces = (script) => { account.namespace = account.namespace.filter((n) => n.script !== script); };
  return {
    async request({ method, path, body }) {
      print(`API  ${method} ${path}${body === undefined ? "" : ` ${JSON.stringify(body)}`}`);
      const last = path.split("?")[0].split("/").at(-1);
      if (method === "GET") {
        if (path.startsWith("/zones?")) return ok([{ id: hex(900), name: ZONE_NAME }]);
        if (path.endsWith("/workers/routes")) return ok([...account.route]);
        if (path.endsWith("/workers/scripts")) return ok([...account.worker]);
        if (path.includes("/durable_objects/namespaces")) return ok([...account.namespace]);
        if (path.includes("/d1/database?")) return ok([...account.d1]);
        return refuse(403, "a stand-in account shows no plan or usage");
      }
      if (path === "/graphql") return refuse(403, "a stand-in account shows no plan or usage");
      if (method === "POST" && path === `/accounts/${ACCOUNT_ID}/d1/database`) {
        const made = { name: body.name, uuid: uuid(account.next++) };
        account.d1.push(made);
        return ok(made);
      }
      if (method === "POST") {
        const made = { id: hex(account.next++), ...body };
        account.route.push(made);
        return ok(made);
      }
      if (method === "PUT") { dropNamespaces(last); return ok({ id: last }); }
      if (path.includes("/workers/routes/")) return drop("route", "id", last);
      if (path.includes("/d1/database/")) return drop("d1", "uuid", last);
      dropNamespaces(last);
      return drop("worker", "id", last);
    },
    async run(args) {
      print(`RUN  npx --no-install wrangler ${args.join(" ")}`);
      if (args[0] !== "deploy") return;
      const { readFileSync } = await import("node:fs");
      const config = JSON.parse(readFileSync(args[2], "utf8"));
      print(`     its configuration: ${JSON.stringify(config)}`);
      print(`     its secrets, by name: ${Object.keys(JSON.parse(readFileSync(args[4], "utf8"))).join(", ")}`);
      account.worker.push({ id: config.name, tag: hex(account.next++), migration_tag: config.migrations.at(-1).tag });
      for (const c of config.migrations.flatMap((m) => m.new_sqlite_classes)) account.namespace.push({ script: config.name, class: c, id: hex(account.next++) });
    },
    async page(url) {
      print(`GET  ${url}`);
      return { status: 200, text: url.includes("/api/slug/") ? '{"available":true}' : '<meta name="citadel-deployment" content="staging">' };
    },
  };
}

/** GitHub's record and issues, in memory: requests are printed. */
export function dryGithub(rows, issues, print) {
  return async (method, path, body) => {
    print(`NOTE ${method} github:${path}${body === undefined ? "" : ` ${JSON.stringify(body.payload ?? body)}`}`);
    if (path.startsWith("/issues")) {
      if (method === "GET") return issues.filter((i) => i.state === "open");
      if (path === "/issues") { issues.push({ number: issues.length + 1, state: "open", user: { login: RECORD_AUTHOR }, ...body }); return issues.at(-1); }
      const issue = issues[Number(path.split("/")[2]) - 1];
      return method === "PATCH" ? Object.assign(issue, body) : issue;
    }
    if (method === "GET") return [...rows];
    rows.push({ id: rows.length + 1, environment: body.environment, creator: { login: RECORD_AUTHOR }, payload: body.payload, created_at: new Date().toISOString() });
    return rows.at(-1);
  };
}
