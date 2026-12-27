/**
 * When cargo deny may judge by the copy of the advisory database already on this machine. Pure.
 *
 * It fetches the database first, always. A laptop with no link then failed every commit with fourteen
 * "problems" that were one missing connection. Here, and only when that fetch failed on the network, a
 * copy fetched within the last week will do, and the run says so. CI never takes it: what merges is
 * judged by today's advisories.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_AGE_DAYS = 7;

/** Whether cargo deny could not reach the database's server (its --format json log); any other failure is not this. */
export function couldNotReach(jsonLines) {
  return jsonLines.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line).fields)
    .some((fields) => fields?.level === 'ERROR' && /^failed to fetch advisory database .*(error sending request|IO error occurred when talking to the server)/s.test(fields.message));
}

/** Where deny.toml keeps the database. */
export function databasePath(config, home) {
  const path = /^db-path = "([^"]+)"$/m.exec(config)?.[1];
  if (path === undefined) throw new Error('deny.toml names no db-path');
  return path.replace(/^~(?=\/)/, home);
}

/**
 * @param {{ ci: boolean, fetchedAt: number|null, now: number }} input fetchedAt: when the copy here was last fetched, in epoch ms; null for no copy
 * @returns {{ use: boolean, say: string }}
 */
export function copyHere({ ci, fetchedAt, now }) {
  const reason = "couldn't reach the advisory database";
  if (ci) return { use: false, say: `${reason}; CI judges only by a fresh one` };
  if (fetchedAt === null) return { use: false, say: `${reason}, and there is no copy on this machine` };
  const days = (now - fetchedAt) / DAY_MS;
  const age = days < 1 ? `${Math.floor(days * 24)} hours` : `${days.toFixed(1)} days`;
  if (days > MAX_AGE_DAYS || days < 0) return { use: false, say: `${reason}, and the copy on this machine is ${age} old (${MAX_AGE_DAYS} days at most)` };
  return { use: true, say: `${reason}: judging by the copy on this machine, fetched ${age} ago` };
}
