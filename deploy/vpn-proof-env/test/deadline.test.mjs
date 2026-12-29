/** This machine's own deadline: it asks for the delete once the time has come, for its own environment only, and never outlives what started it. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { after, test } from "node:test";
import { ISSUE_TITLE } from "../issue.mjs";
import { DUE_HOURS, LIMIT_HOURS } from "../names.mjs";
import { atTheEnd, cleanUp, ISSUE, lives, NEXT, SCRIPT, until, world } from "./deadline-world.mjs";

const RUN = /workflow run vpn-proof-env\.yml --ref feat\/vpn -f action=delete -f send=true/;
after(cleanUp); // the waiting ones would keep this file from ending

test("it is set for between the schedule's age and the limit, for the one open issue of the workflow's own", async () => {
  const w = world({ open: ISSUE, viewed: "OPEN no-such-issue-a" });
  const r = await w.start();
  assert.equal(r.status, null, r.said);
  assert.ok(r.hours > DUE_HOURS && r.hours < LIMIT_HOURS - 2, `${r.hours}`);
  assert.equal(w.read("deadline.issue"), ISSUE);
  assert.match(w.read("asked"), /issue list --app github-actions /, "strangers' issues are left out by GitHub, not here");
  assert.ok(await until(() => /already waiting/.test(w.run("start").stderr)));
  assert.match(w.run("cancel").stderr, /not proved gone/);
  assert.ok(lives(r.pid));
  assert.doesNotMatch(w.read("asked"), RUN);
  assert.ok(readFileSync(SCRIPT, "utf8").includes(`"${ISSUE_TITLE}"`));
});

test("at the deadline it asks for the real delete, if that environment is the one that is up", async () => {
  const w = world({ open: ISSUE });
  w.put("deadline.at", 1);
  w.put("deadline.issue", ISSUE);
  assert.equal(await (await w.start()).ended(), 0);
  assert.match(w.read("asked"), RUN);
});

test("an environment that went, or was followed by another, is never asked for", async () => {
  for (const open of [undefined, NEXT]) {
    const w = world({ open: ISSUE });
    w.put("deadline.at", Math.floor(Date.now() / 1000) + 3);
    w.put("deadline.issue", ISSUE);
    const { ended } = await w.start();
    w.answers({ open });
    assert.equal(await ended(), 0);
    assert.match(w.read("deadline.log"), /is not the open one/);
    assert.doesNotMatch(w.read("asked"), RUN);
  }
});

test("a time kept for one environment is not used for the next, though the number be the same", async () => {
  const w = world({ open: NEXT });
  w.put("deadline.at", 1);
  w.put("deadline.issue", ISSUE);
  const r = await w.start();
  assert.ok(r.hours > 19.9, `${r.hours}`);
  assert.equal(w.read("deadline.issue"), NEXT);
});

test("the same command again goes on to the same time, and a stranger with the old process id is left alone", async () => {
  const w = world({ open: ISSUE });
  const other = spawn("sleep", ["60"]);
  atTheEnd(() => other.kill());
  const at = Math.floor(Date.now() / 1000) + 3600;
  w.put("deadline.pid", other.pid);
  w.put("deadline.at", at);
  w.put("deadline.issue", ISSUE);
  const r = await w.start();
  assert.notEqual(r.pid, other.pid);
  assert.equal(w.read("deadline.at"), String(at));
  assert.match(r.said, /in (59|60) minutes/);
  const gone = world({ viewed: "CLOSED no-such-issue-a" });
  gone.put("deadline.pid", other.pid);
  gone.put("deadline.issue", ISSUE);
  assert.equal(gone.run("cancel").status, 0);
  assert.ok(lives(other.pid));
});

test("a time that is missing or not a number is a failure, never now", () => {
  for (const at of [undefined, "", "soon", "-1", "1 2"]) {
    const w = world({ open: ISSUE });
    w.put("deadline.issue", ISSUE);
    if (at !== undefined) w.put("deadline.at", at);
    for (const mode of ["wait", "start"]) {
      const r = w.run(mode);
      assert.equal(r.status, 1, `${mode} ${at}`);
      assert.match(r.stderr, /deadline\.at does not hold a time/);
    }
    assert.doesNotMatch(w.read("asked"), RUN);
  }
});

test("called off only when GitHub says that very issue is closed", async () => {
  const silent = world(undefined);
  silent.put("deadline.issue", ISSUE);
  assert.match(silent.run("cancel").stderr, /does not answer: not cancelled/);
  assert.match(silent.run("start").stderr, /GitHub does not answer/);
  assert.match(world({}).run("start").stderr, /no environment is up/);
  const w = world({ open: ISSUE, viewed: "CLOSED no-such-issue-b" });
  const { ended } = await w.start();
  await until(() => w.run("start").status === 1);
  assert.equal(w.run("cancel").status, 1);
  w.answers({ viewed: "CLOSED no-such-issue-a" });
  assert.equal(w.run("cancel").status, 0);
  await ended();
  assert.equal(w.read("deadline.at") + w.read("deadline.issue"), "");
});

test("gh is the path it is given and nothing else: none, a bare name or a path that is gone is refused", async () => {
  const w = world({ open: ISSUE });
  for (const path of ["", "gh", "bin/gh", `${w.gh}-gone`]) assert.match(w.run("start", path).stderr, /is not the full path of a program/, path);
  assert.doesNotMatch(readFileSync(SCRIPT, "utf8").replace(/^\s*#.*$/gm, ""), /command -v|(?:^|[\s(;&|])gh\s/m, "no line of it calls gh by name");
  const { ended } = await w.start();
  rmSync(w.gh);
  assert.equal(await ended(), 1);
  assert.match(w.read("deadline.log"), /gh is gone: ended, and nothing is asked for/);
});

test("it ends when its directory is gone", async () => {
  const w = world({ open: ISSUE });
  const { ended } = await w.start();
  rmSync(w.dir, { recursive: true });
  assert.equal(await ended(), 1);
});

// The run of these tests, killed: what left a waiting process behind on 2026-12-25.
for (const signal of ["SIGTERM", "SIGKILL"]) {
  test(`a test run ended by ${signal} leaves no waiting process`, async () => {
    const held = spawn(process.execPath, ["--input-type=module", "-e", `
      import { ISSUE, world } from ${JSON.stringify(new URL("./deadline-world.mjs", import.meta.url).href)};
      const w = world({ open: ISSUE });
      const { pid } = await w.start();
      console.log(JSON.stringify({ pid, dir: w.dir }));
      setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "inherit"] });
    atTheEnd(() => held.kill("SIGKILL"));
    const { pid, dir } = JSON.parse(await new Promise((r) => held.stdout.once("data", r)));
    atTheEnd(() => { rmSync(dir, { recursive: true, force: true }); });
    assert.ok(lives(pid));
    held.kill(signal);
    assert.ok(await until(() => !lives(pid)), "still waiting after the run that started it was killed");
    if (signal === "SIGTERM") assert.ok(!existsSync(dir));
    else assert.match(readFileSync(`${dir}/deadline.log`, "utf8"), /what started this is gone: ended, and nothing is asked for/);
    if (existsSync(`${dir}/asked`)) assert.doesNotMatch(readFileSync(`${dir}/asked`, "utf8"), RUN);
  });
}
