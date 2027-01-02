/**
 * Which checks of the gates CI splits (SHARDED_GATES) each shard runs, and whether the shards together ran
 * them all. Pure.
 *
 * A check of the UI sweep goes to one shard whole, every width and theme of it: some judge all their legs
 * together (`afterAll`). The split is by measured time (shard-times/<gate>.json), so a new check needs no
 * edit anywhere: it counts as an average one until the times are taken again.
 */

/** Every gate the sweep shards run, by its record's name; each must leave a record from every shard. */
export const SHARDED_GATES = ['ui-sweep', 'phone-fit', 'start-bars'];
/** Of those, the gates split by check, every leg of a check together: a record's label is a check's name and its leg (`name [leg]`). The others split by leg. */
export const SPLIT_BY_CHECK = ['ui-sweep', 'start-bars'];

/** `UI_SWEEP_SHARD`: `sweep-2/4` is the second of four; unset is the whole sweep, in one run. */
export function shardFrom(value) {
  if (value === undefined || value === '') return { index: 1, of: 1 };
  const [, index, of] = (/^sweep-(\d+)\/(\d+)$/.exec(value) ?? []).map(Number);
  if (!(index >= 1 && index <= of)) throw new Error(`UI_SWEEP_SHARD must be sweep-<n>/<of>; got '${value}'`);
  return { index, of };
}

/** Longest first, each to the shard with the least so far. @param {string[]} names @param {Record<string, number>} seconds @returns {string[][]} per shard, in the order of `names` */
export function splitByTime(names, seconds, of) {
  const known = names.filter((n) => Object.hasOwn(seconds, n));
  if (known.length === 0) throw new Error('the measured times have none of the checks');
  const average = known.reduce((sum, n) => sum + seconds[n], 0) / known.length;
  const cost = (n) => (Object.hasOwn(seconds, n) ? seconds[n] : average);
  const load = new Array(of).fill(0);
  const shardOf = new Map();
  for (const name of [...names].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1))) {
    const at = load.indexOf(Math.min(...load));
    load[at] += cost(name);
    shardOf.set(name, at);
  }
  return load.map((_, at) => names.filter((n) => shardOf.get(n) === at));
}

/**
 * What is wrong with one gate's records together: a shard missing, or a check that ran nowhere or twice.
 * @param {{ index: number, of: number, all: string[], ran: { label: string, ms: number }[] }[]} records `all`: the whole gate's labels
 */
export function unitedProblems(records) {
  if (records.length === 0) return ['no shard left a record'];
  const problems = [];
  const [{ of, all }] = records;
  if (all.length === 0) problems.push('the gate lists no checks');
  for (let index = 1; index <= of; index++) {
    const found = records.filter((r) => r.index === index).length;
    if (found !== 1) problems.push(`shard ${index} of ${of} left ${found} records`);
  }
  if (records.some((r) => r.of !== of || JSON.stringify(r.all) !== JSON.stringify(all))) problems.push('the shards do not agree on what the whole gate is');
  const times = new Map();
  for (const { label } of records.flatMap((r) => r.ran)) times.set(label, (times.get(label) ?? 0) + 1);
  for (const label of all) if (!times.has(label)) problems.push(`ran in no shard: ${label}`);
  for (const [label, n] of times) {
    if (n > 1) problems.push(`ran ${n} times: ${label}`);
    if (!all.includes(label)) problems.push(`ran, but is not in the gate: ${label}`);
  }
  return problems;
}

/** Seconds per check, for shard-times/<gate>.json: a label is a name in `names`, or a name and its leg (`name [leg]`). */
export function secondsPerCheck(records, nameOf) {
  const ms = new Map();
  for (const { label, ms: took } of records.flatMap((r) => r.ran)) {
    const name = nameOf(label);
    ms.set(name, (ms.get(name) ?? 0) + took);
  }
  return Object.fromEntries([...ms].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, total]) => [name, Math.round(total / 100) / 10]));
}
