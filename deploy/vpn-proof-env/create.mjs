/**
 * Makes the proof environment: the database, the Worker with its Durable Objects, and last the
 * route that lets anyone reach it. Each is written down as `intended` just before it is asked for
 * and as `made`, with its id, just after, so a run that stops anywhere leaves a record
 * delete.mjs can finish from. Before anything is made an issue is opened with the steps by hand
 * (issue.mjs), kept current with each id, for when neither the record nor this run is left.
 */
import { preflight } from "./check.mjs";
import { proofConfig, proofSecrets } from "./config.mjs";
import { missingOthers, unrecorded } from "./delete.mjs";
import { stepsByHand } from "./issue.mjs";
import { D1, DUE_HOURS, hostOf, isOurs, labelOf, LIMIT_HOURS, routeOf, STAGING_SLUG_API, WORKER } from "./names.mjs";
import { requireMastersProfiles } from "./profiles.mjs";
import { liveEnvironment } from "./record.mjs";

/**
 * `io`: `{cf, record, issue, page, say, pause, now, random(bytes) -> hex, readStaging, withFiles}`.
 * `inputs`: `{salt, verifier}`. `requireProfiles` throws unless master's delete would judge by the
 * same names.
 */
export async function createEnvironment(io, inputs, requireProfiles = requireMastersProfiles) {
  requireProfiles();
  const { cf, record, say } = io;
  const seed = io.random(32);
  // Never printed by this code; were anything else to, GitHub's log would hide it.
  if (process.env.GITHUB_ACTIONS === "true") process.stdout.write(`::add-mask::${seed}\n`);
  const secrets = proofSecrets({ salt: inputs.salt, verifier: inputs.verifier, seed });

  const checked = await preflight(cf, io.now());
  for (const line of checked.lines) say(line);
  if (checked.refusals.length) throw new Error(`nothing was made: ${checked.refusals.join("; ")}`);
  for (const what of checked.unknown) say(`NOT KNOWN, and going on: ${what}`);

  const live = liveEnvironment(await record.read());
  if (live) throw new Error(`nothing was made: ${live.host} is recorded as up since ${live.since}; delete it first`);
  const tracked = await io.issue.open();
  if (tracked.length) throw new Error(`nothing was made: issue #${tracked[0]} says an environment is up; follow the steps in it first`);
  const listed = await cf.all();
  const missing = missingOthers(listed);
  if (missing.length) throw new Error(`nothing was made: the listing lacks ${missing.join(", ")}, so it is not our whole account`);
  const there = unrecorded([], listed);
  if (there.length) throw new Error(`nothing was made: already there: ${there.join(", ")}`);

  const env = io.random(6);
  const label = labelOf(env);
  const host = hostOf(label);
  const free = await io.page(`${STAGING_SLUG_API}${label}`);
  if (free.status !== 200 || JSON.parse(free.text).available !== true) throw new Error(`nothing was made: staging does not say ${label} is free (HTTP ${free.status})`);

  /** What `list` answers once `there(it)`, asked again for about a minute: Cloudflare may list a new thing late, and one whose id is never noted is one the delete refuses. */
  async function awaited(list, there) {
    for (let attempt = 1; ; attempt++) {
      const found = await list().catch((e) => { if (attempt === 13) throw e; return []; });
      if (there(found) || attempt === 13) return found;
      await io.pause(5);
    }
  }
  const named = (kind, name) => awaited(async () => (await cf.lists[kind]()).filter((r) => r.name === name), (rows) => rows.length > 0);

  const made = [];
  let number;
  const write = async (kind, name, id, state) => {
    await record.write({ env, kind, name, id, state });
    if (state !== "made" || kind === "environment") return;
    made.push({ kind, name, id });
    await io.issue.update(number, stepsByHand(host, made));
  };
  await write("environment", host, null, "made");
  number = await io.issue.create(stepsByHand(host, []));
  say(`issue #${number} is open until this environment is proved gone. By hand, if all else fails:\n${stepsByHand(host, [])}`);

  /**
   * Asks for one thing between its two notes. When asking fails, what is listed under the name
   * (nothing was, a moment ago) is what the failed request made: noted, then the failure goes on.
   */
  async function make(kind, name, ask) {
    await write(kind, name, null, "intended");
    try {
      const id = await ask();
      await write(kind, name, id, "made");
      return id;
    } catch (e) {
      const found = await named(kind, name).catch(() => []);
      if (found.length === 1) await write(kind, name, found[0].id, "made");
      throw e;
    }
  }

  say(`making the database ${D1}`);
  const d1Id = await make("d1", D1, () => cf.createD1(D1));

  const config = proofConfig(await io.readStaging(), { host, d1Id, issuedAt: Math.floor(io.now().getTime() / 1000) });
  // The gate holds the configuration to what the record says, read back from where it is kept.
  let recordedD1;
  for (let again = 0; again < 5 && !recordedD1; again++) {
    if (again) await io.pause(3); // GitHub may list a note a moment after taking it
    recordedD1 = liveEnvironment(await record.read())?.items.find((i) => i.kind === "d1" && i.state === "made")?.id;
  }
  await io.withFiles(config, secrets, async (file, secretsFile) => {
    const checkedFile = { file, config, d1Id: recordedD1 };
    await cf.wrangler(["d1", "migrations", "apply", D1, "--remote", "--config", file], checkedFile);
    say(`uploading the Worker ${WORKER}`);
    await make("worker", WORKER, async () => {
      await cf.wrangler(["deploy", "--config", file, "--secrets-file", secretsFile], checkedFile);
      const [worker] = await named("worker", WORKER);
      if (!worker) throw new Error("the upload succeeded and the Worker is not listed");
      return worker.id;
    });
  });
  const wanted = config.migrations[0].new_sqlite_classes.length;
  const namespaces = await awaited(async () => (await cf.lists.namespace()).filter((n) => isOurs("namespace", n.name)), (rows) => rows.length === wanted);
  for (const n of namespaces) await write("namespace", n.name, n.id, "made");
  if (namespaces.length !== wanted) throw new Error(`the Worker has ${namespaces.length} Durable Object namespaces listed`);

  say(`opening ${host}`);
  await make("route", routeOf(host), () => cf.createRoute(routeOf(host)));

  for (let attempt = 1; ; attempt++) {
    const page = await io.page(`https://${host}/create`).catch((e) => ({ status: 0, text: String(e) }));
    if (page.status === 200 && page.text.includes('name="citadel-deployment" content="staging"')) break;
    if (attempt === 12) throw new Error(`https://${host}/create never served the page just uploaded (last: HTTP ${page.status})`);
    await io.pause(5);
  }
  const by = new Date(io.now().getTime() + LIMIT_HOURS * 3600_000).toISOString();
  say(`UP: https://${host}`);
  say(`DELETE IT BY ${by}: run this workflow with action=delete, send=true. The scheduled check deletes it from ${DUE_HOURS} hours on if nobody does, as late as GitHub starts it.`);
  return { host, by };
}
