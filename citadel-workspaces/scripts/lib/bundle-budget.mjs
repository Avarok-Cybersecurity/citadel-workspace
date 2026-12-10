/**
 * The landing bundle budget, derived from the files in citadel-workspaces/bundle-budget/. Pure.
 *
 *   budget = baseline's measured size + the sum of every entry's (after - before) + DRIFT_KB
 *
 * It was one number and one history comment in check-bundle-budget.mjs, so any two pull requests
 * that raised it conflicted on both. Now a change adds one file of its own:
 *
 *   bundle-budget/<YYYY-MM-DD>-<slug>.md
 *     ---
 *     before: 362.10      KB `npm run check:bundle` prints for master, in the same environment
 *     after: 362.30       KB it prints with the change
 *     ---
 *     What the growth is, and why it cannot load after the landing page.
 *
 * Why a sum: growths add. If master fits its budget and a change records what it adds, master with
 * the change fits too; so do two such changes in either order, which neither "the last number
 * wins" nor "the highest number wins" gives. Why the drift is added once, not per entry: entries
 * state sizes, not targets, so slack does not pile up as they do. An entry that shrinks the path
 * (after below before) lowers the budget by as much.
 */

/** KB above the recorded sizes: a rebuild of the same tree moves the total by up to ~35 B, and this is ~100 B. */
export const DRIFT_KB = 0.1;
export const BASELINE = 'baseline.md';

const ENTRY_NAME = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(-[a-z0-9]+)*\.md$/;
const SIZE = /^\d+\.\d{2}$/;
/** Characters a reason needs, so that "why" or "grew" is not one. */
const MIN_REASON = 40;

/** Hundredths of a KB as an integer: the sizes are summed exactly, whatever the order. */
const hundredths = (size) => Math.round(Number(size) * 100);

/** One file's fields and reason; throws, naming the file, on anything but exactly `keys` and a reason. */
function parse(name, text, keys) {
  const fail = (why) => { throw new Error(`bundle-budget/${name}: ${why}`); };
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!match) return fail(`expected a "---" block with ${keys.join(' and ')}, then the reason`);
  const fields = {};
  for (const line of match[1].split('\n')) {
    const [, key, value] = /^([a-z]+): (.+)$/.exec(line) ?? fail(`cannot read "${line}"`);
    if (!keys.includes(key) || key in fields) fail(`unexpected or repeated "${key}"`);
    if (!SIZE.test(value)) fail(`${key} must be KB with two decimals, as the check prints it, not "${value}"`);
    fields[key] = hundredths(value);
  }
  for (const key of keys) if (!(key in fields)) fail(`has no "${key}"`);
  if (match[2].trim().length < MIN_REASON) fail(`gives no reason (at least ${MIN_REASON} characters): say what grew and why it cannot load later`);
  return fields;
}

/**
 * The budget in KB, and each entry's growth, from the directory's files.
 * @param {{ name: string, text: string }[]} files every file in bundle-budget/
 * @returns {{ budgetKb: number, entries: { name: string, growthKb: number }[] }}
 */
export function bundleBudget(files) {
  const baseline = files.find((f) => f.name === BASELINE);
  if (!baseline) throw new Error(`bundle-budget/${BASELINE} is missing: there is no size to add the entries to`);
  let total = parse(BASELINE, baseline.text, ['measured']).measured;
  const entries = files.filter((f) => f !== baseline).map(({ name, text }) => {
    if (!ENTRY_NAME.test(name)) throw new Error(`bundle-budget/${name}: an entry is named <YYYY-MM-DD>-<slug>.md`);
    const { before, after } = parse(name, text, ['before', 'after']);
    if (before === after) throw new Error(`bundle-budget/${name}: before and after are equal, so it changes nothing; remove it`);
    total += after - before;
    return { name, growthKb: (after - before) / 100 };
  });
  return { budgetKb: (total + hundredths(DRIFT_KB)) / 100, entries };
}
