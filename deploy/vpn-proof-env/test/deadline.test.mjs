/** This machine's own deadline: it asks for the delete once the time has come, and is not called off early. gh is stood in for. */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ISSUE_TITLE } from "../issue.mjs";
import { DUE_HOURS, LIMIT_HOURS } from "../names.mjs";

const SCRIPT = fileURLToPath(new URL("../deadline.sh", import.meta.url));
const cleanup = [];
after(() => cleanup.forEach((f) => f()));

/** `issues`: `{number: "OPEN" | "CLOSED"}`; undefined for a GitHub that does not answer. */
function world(issues) {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-deadline-")), bin = mkdtempSync(join(tmpdir(), "vpn-proof-gh-"));
  cleanup.push(() => { for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }); });
  const put = (f, text) => writeFileSync(join(dir, f), String(text));
  const github = (now) => writeFileSync(join(bin, "gh"), `#!/bin/sh
echo "$*" >> '${dir}/asked'
case "$1 $2 $3" in
  "issue list "*) ${now ? `echo "${Object.keys(now).find((n) => now[n] === "OPEN") ?? ""}"` : "exit 1"} ;;
  ${Object.entries(now ?? {}).map(([n, s]) => `"issue view ${n}") echo ${s} ;;`).join("\n  ")}
  "issue view "*) exit 1 ;;
esac
`, { mode: 0o755 });
  github(issues);
  const run = (mode) => spawnSync("bash", [SCRIPT, mode, dir], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8").trim() : "");
  /** `start`, its waiter stopped at the end of the file. */
  const start = () => {
    const r = run("start");
    const pid = Number(read("deadline.pid"));
    if (r.status === 0) cleanup.push(() => { try { process.kill(pid); } catch { /* over */ } });
    return { ...r, pid, hours: (Number(read("deadline.at")) - Date.now() / 1000) / 3600 };
  };
  return { dir, put, github, run, read, start };
}
const RUN = /workflow run vpn-proof-env\.yml --ref feat\/vpn -f action=delete -f send=true/;
const lives = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("it is set for between the schedule's age and the limit, for the one open issue of the workflow's own", () => {
  const w = world({ 7: "OPEN" });
  const r = w.start();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.hours > DUE_HOURS && r.hours < LIMIT_HOURS - 2, `${r.hours}`);
  assert.equal(w.read("deadline.issue"), "7");
  assert.match(w.read("asked"), /issue list --app github-actions /, "strangers' issues are left out by GitHub, not here");
  assert.match(w.run("start").stderr, /already waiting/);
  assert.doesNotMatch(w.read("asked"), RUN);
  assert.match(w.run("cancel").stderr, /#7 is still open: not proved gone/);
  assert.ok(lives(r.pid));
});

test("at the deadline it asks for the real delete, if that environment is still up", () => {
  const w = world({ 7: "OPEN" });
  w.put("deadline.at", 1);
  w.put("deadline.issue", 7);
  assert.equal(w.run("wait").status, 0);
  assert.match(w.read("asked"), RUN);
});

test("a deadline forgotten for one environment never asks for the delete of the next", () => {
  const w = world({ 7: "CLOSED", 8: "OPEN" });
  w.put("deadline.at", 1);
  w.put("deadline.issue", 7);
  const r = w.run("wait");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /#7 is CLOSED/);
  assert.doesNotMatch(w.read("asked"), RUN);
});

test("a time kept for one environment is not used for the next", () => {
  const w = world({ 7: "CLOSED", 8: "OPEN" });
  w.put("deadline.at", 1);
  w.put("deadline.issue", 7);
  const r = w.start();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.hours > 19.9, `${r.hours}`);
  assert.equal(w.read("deadline.issue"), "8");
});

test("a time that is missing or not a number is a failure, never now", () => {
  for (const at of [undefined, "", "soon", "-1", "1 2"]) {
    const w = world({ 7: "OPEN" });
    w.put("deadline.issue", 7);
    if (at !== undefined) w.put("deadline.at", at);
    for (const mode of ["wait", "start"]) {
      const r = w.run(mode);
      assert.equal(r.status, 1, `${mode} ${at}`);
      assert.match(r.stderr, /deadline\.at does not hold a number/);
    }
    assert.doesNotMatch(w.read("asked"), RUN);
  }
});

test("the time going missing during the wait changes nothing", () => {
  const w = world({ 7: "OPEN" });
  const { pid } = w.start();
  spawnSync("sleep", ["0.5"]);
  rmSync(join(w.dir, "deadline.at"));
  spawnSync("sleep", ["0.5"]);
  assert.ok(lives(pid));
  assert.doesNotMatch(w.read("asked"), RUN);
  assert.match(readFileSync(SCRIPT, "utf8"), /while \[ "\$\(date \+%s\)" -lt "\$at" \]/, "the loop asks nothing of the file");
});

test("called off only when GitHub says that issue is closed", () => {
  const silent = world(undefined);
  silent.put("deadline.issue", 7);
  assert.match(silent.run("cancel").stderr, /does not answer: not cancelled/);
  assert.match(silent.run("start").stderr, /GitHub does not answer/);
  assert.match(world({}).run("start").stderr, /no environment is up/);
  const w = world({ 7: "OPEN" });
  const { pid } = w.start();
  w.github({ 7: "CLOSED" });
  assert.equal(w.run("cancel").status, 0);
  spawnSync("sleep", ["0.3"]);
  assert.ok(!lives(pid));
  assert.equal(w.read("deadline.at") + w.read("deadline.issue"), "");
  assert.ok(readFileSync(SCRIPT, "utf8").includes(`"${ISSUE_TITLE}"`));
});

test("another process that got the id after a reboot is neither believed nor stopped, and the same time stands", () => {
  const w = world({ 7: "OPEN" });
  const other = spawn("sleep", ["60"]);
  cleanup.push(() => other.kill());
  const at = Math.floor(Date.now() / 1000) + 3600;
  w.put("deadline.pid", other.pid);
  w.put("deadline.at", at);
  w.put("deadline.issue", 7);
  const r = w.start();
  assert.equal(r.status, 0, r.stderr);
  assert.notEqual(r.pid, other.pid);
  assert.equal(w.read("deadline.at"), String(at));
  assert.match(r.stdout, /in (59|60) minutes/);
  const gone = world({ 7: "CLOSED" });
  gone.put("deadline.pid", other.pid);
  gone.put("deadline.issue", 7);
  assert.equal(gone.run("cancel").status, 0);
  assert.ok(lives(other.pid));
});
