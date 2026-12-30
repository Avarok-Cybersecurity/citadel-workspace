/**
 * What each of the Worker's Cron triggers runs (wrangler.toml [triggers]): every minute, the check
 * of our relay servers (control/turn/check.mjs) and which published pages may be shown
 * (control/publishing/standing.mjs); every 15, the usage monitor (control/monitor.mjs)
 * and the deletion of problem reports past their 90 days and relay usage (TURN and pairs) past its 120.
 */
import { runMonitor } from "./monitor.mjs";
import { checkPool } from "./turn/check.mjs";
import { settlePublishedSites } from "./publishing/standing.mjs";

const JOBS = {
  "* * * * *": (io, cfg, turn) => Promise.all([checkPool(io, turn), settlePublishedSites(io, cfg)]),
  "*/15 * * * *": async (io, cfg, turn) => {
    await runMonitor(io, cfg, turn);
    await io.turnUsage.purge(io.now());
    await io.wtPairUsage.purge(io.now());
    await io.bugReports.purge(io.nowMs());
  },
};
/** The schedules handled here; wrangler.toml's must be exactly these (test/production-config.test.mjs). */
export const SCHEDULES = Object.keys(JOBS);

export async function runScheduled(cron, io, cfg, turn) {
  if (!Object.hasOwn(JOBS, cron)) throw new Error(`no job for the schedule ${cron}`);
  await JOBS[cron](io, cfg, turn);
}
