/**
 * Removes the proof environment: only what the record says was made, and of that only what still
 * has both its recorded id and one of this environment's names. Everything is judged before
 * anything is removed, so one doubt leaves it all in place and says why. Safe to run again, and
 * after a create that stopped anywhere.
 *
 * The listings find out whether a recorded thing is still there and check the end; they never
 * choose what to remove.
 */
import { DUE_HOURS, isOurs, OTHERS } from "./names.mjs";
import { isDue, liveEnvironment } from "./record.mjs";

const KINDS = ["route", "namespace", "worker", "d1"];

/**
 * What to do about each recorded item, given what is listed now:
 * `{remove: [item], absent: [item], refusals: [string]}`. Pure.
 */
export function judge(items, listed) {
  const out = { remove: [], absent: [], refusals: [] };
  for (const item of items) {
    const { kind, name, id, state } = item;
    if (!isOurs(kind, name)) { out.refusals.push(`${kind} ${JSON.stringify(name)} is recorded, and is not a name of this environment`); continue; }
    const byName = listed[kind].filter((r) => r.name === name);
    const byId = id === null ? [] : listed[kind].filter((r) => r.id === id);
    if (state === "gone" || (byName.length === 0 && byId.length === 0)) {
      if (byName.length === 0 && byId.length === 0) out.absent.push(item);
      else out.refusals.push(`${kind} ${name} is recorded as gone and is there: something else made it`);
    } else if (id === null) {
      out.refusals.push(`${kind} ${name} is there, but its id was never recorded: find out who made it, and remove it by hand if it is ours`);
    } else if (byId.length === 1 && byName.length === 1 && byId[0] === byName[0]) {
      out.remove.push(item);
    } else {
      out.refusals.push(`${kind} ${name} does not have the recorded id ${id}: what is there is not what was made`);
    }
  }
  return out;
}

/** This environment's names that `listed` still holds and `items` does not account for. */
export function unrecorded(items, listed) {
  const known = new Set(items.map((i) => `${i.kind} ${i.name}`));
  // A Worker's namespaces go with it: one is only unexplained when its Worker is.
  const worker = items.some((i) => i.kind === "worker");
  return KINDS.flatMap((kind) => listed[kind]
    .filter((r) => isOurs(kind, r.name) && !known.has(`${kind} ${r.name}`) && !(kind === "namespace" && worker))
    .map((r) => `${kind} ${r.name}`));
}

/** Why `listed` cannot be a listing of our account, or []. */
export const missingOthers = (listed) =>
  Object.entries(OTHERS).flatMap(([kind, names]) => names.filter((n) => !listed[kind].some((r) => r.name === n)).map((n) => `${kind} ${n}`));

async function look(cf) {
  const listed = await cf.all();
  const missing = missingOthers(listed);
  if (missing.length) throw new Error(`the listing lacks ${missing.join(", ")}, which production and staging always have: not trusting it`);
  return listed;
}

/** The recorded environment, and the open tracking issues; an issue with nothing recorded is a lost record, never "nothing to do". */
async function recorded({ record, issue }) {
  const live = liveEnvironment(await record.read());
  const tracked = await issue.open();
  if (live === null && tracked.length) throw new Error(`issue ${tracked.map((n) => `#${n}`).join(", ")} says an environment is up and the record does not: the record is lost. Follow the steps in the issue by hand`);
  return { live, tracked };
}

/** Whether the unattended delete should start. */
export const overdue = async (io) => isDue((await recorded(io)).live, io.now().getTime(), DUE_HOURS);

/** `ifDue`: the unattended delete, which leaves one made since it was decided on. */
export async function deleteEnvironment({ cf, record, issue, say, pause, now }, { ifDue = false } = {}) {
  const { live, tracked } = await recorded({ record, issue });
  if (ifDue && live !== null && !isDue(live, now().getTime(), DUE_HOURS)) { say(`${live.host} is recorded since ${live.since}, under ${DUE_HOURS} hours ago: left alone`); return "not due"; }
  let before = await look(cf);
  // Something made a moment ago may not be listed yet, which must not read as already gone.
  const unseen = () => (live?.items ?? []).some((i) => i.state === "made" && i.id !== null && !before[i.kind].some((r) => r.id === i.id));
  for (let again = 0; again < 3 && unseen(); again++) { await pause(10); before = await look(cf); }
  const strays = unrecorded(live?.items ?? [], before);
  if (strays.length) throw new Error(`there, but not in the record: ${strays.join(", ")}. Nothing was removed; find out who made it`);
  if (live === null) { say("nothing is recorded and nothing of this environment is there: nothing to do"); return "nothing"; }

  const verdict = judge(live.items, before);
  if (verdict.refusals.length) throw new Error(`nothing was removed:\n  ${verdict.refusals.join("\n  ")}`);
  const gone = (item) => record.write({ env: live.env, kind: item.kind, name: item.name, id: item.id, state: "gone" });
  const pick = (kind) => verdict.remove.filter((i) => i.kind === kind);

  for (const item of pick("route")) { say(`removing the route ${item.name}`); await cf.deleteRoute(item); await gone(item); }
  const [worker] = pick("worker");
  if (worker) {
    if (pick("namespace").length) {
      say("emptying the Worker: its Durable Objects are deleted with everything they store");
      // Cloudflare documents this as permanent. Were it refused, the Worker's own removal below
      // still takes its namespaces, and the check at the end is what decides.
      try {
        await cf.emptyWorker(worker, before.worker.find((w) => w.id === worker.id).migration);
      } catch (e) { say(`WARNING: the empty upload was refused, so the Worker is removed as it is: ${e.message}`); }
    }
    say(`removing the Worker ${worker.name}`);
    await cf.deleteWorker(worker);
    await gone(worker);
  }
  for (const item of pick("d1")) { say(`removing the database ${item.name}`); await cf.deleteD1(item); await gone(item); }

  say("checking that nothing is left");
  for (let attempt = 1; ; attempt++) {
    const after = await look(cf);
    const ids = new Set(live.items.map((i) => i.id).filter((id) => id !== null));
    const left = KINDS.flatMap((kind) => after[kind].filter((r) => isOurs(kind, r.name) || ids.has(r.id)).map((r) => `${kind} ${r.name}`));
    if (left.length === 0) break;
    if (attempt === 6) throw new Error(`still there after the delete: ${left.join(", ")}. Run the delete again`);
    await pause(10);
  }
  const proof = "PROVED GONE: no route, Worker, Durable Object namespace or database of this environment is listed, by name or by recorded id; production's and staging's are";
  // The issue first: stopped between the two, the next delete finds the record and ends it.
  for (const number of tracked) await issue.close(number, proof);
  await record.write({ env: live.env, kind: "environment", name: live.host, id: null, state: "gone" });
  say(proof);
  return "deleted";
}
