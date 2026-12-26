/** What deadline.test.mjs runs deadline.sh in: its own directory, and a stand-in for gh. */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SCRIPT = fileURLToPath(new URL("../deadline.sh", import.meta.url));
/** GitHub numbers issues from 1 and gives none of these ids, so no real issue is ever meant. */
export const ISSUE = "0 no-such-issue-a", NEXT = "0 no-such-issue-b";
export const lives = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// On every way out that a process can act on. SIGKILL is not one: deadline.sh then ends itself.
const cleanup = [];
export const atTheEnd = (f) => cleanup.push(f);
export const cleanUp = () => cleanup.splice(0).forEach((f) => f());
process.on("exit", cleanUp);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(1));

/** `github`: `{ open, viewed }`, what gh's two questions are answered with; undefined for one that does not answer. */
export function world(github) {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-deadline-")), bin = mkdtempSync(join(tmpdir(), "vpn-proof-gh-"));
  const gh = join(bin, "gh");
  atTheEnd(() => { for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }); });
  const put = (f, text) => writeFileSync(join(dir, f), String(text));
  const answers = (now) => writeFileSync(gh, `#!/bin/sh
echo "$*" >> '${dir}/asked'
case "$1 $2" in
  "issue list") ${now ? `echo '${now.open ?? ""}'` : "exit 1"} ;;
  "issue view") ${now ? `echo '${now.viewed ?? ""}'` : "exit 1"} ;;
esac
`, { mode: 0o755 });
  answers(github);
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8").trim() : "");
  /** To its end. */
  const run = (mode, path = gh) => spawnSync("bash", [SCRIPT, mode, dir, path], { encoding: "utf8", timeout: 20_000 });
  /** `start`, left waiting: resolves once it waits, or has ended (`status` is then its own). */
  const start = () => new Promise((resolve) => {
    const child = spawn("bash", [SCRIPT, "start", dir, gh], { stdio: ["ignore", "pipe", "pipe"] });
    atTheEnd(() => child.kill());
    let said = "";
    const closed = new Promise((over) => child.on("close", (status) => over(status)));
    /** Its status, or a failure: a test waiting for ever would hold every process it started. */
    const ended = async () => {
      let timer;
      const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`still waiting after 15 s; it said: ${said}`)), 15_000); });
      try { return await Promise.race([closed, late]); } finally { clearTimeout(timer); }
    };
    const now = (status) => resolve({ pid: child.pid, status, said, ended, hours: (Number(read("deadline.at")) - Date.now() / 1000) / 3600 });
    for (const from of [child.stdout, child.stderr]) from.on("data", (d) => { said += d; if (/is asked for in/.test(said)) now(null); });
    closed.then(now);
  });
  return { dir, gh, put, answers, read, run, start };
}

export async function until(what, seconds = 12) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    if (what()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}
