#!/usr/bin/env node
/**
 * TEMPORARY, deleted with tests/netns/tolerate.mjs, which says how.
 *
 * The VPN is not released on known failures. The full-tunnel test
 * (citadel-workspace-internal-service/tests/netns) is green while each case does what its
 * expected.json says, known failures included, so its green run releases nothing by itself. This
 * refuses while that file still lists a known failure or a waiting case and the commit is on its
 * way to master: a pull request into master that is not a draft, the merge queue, or master itself.
 *
 *   node scripts/check-vpn-full-tunnel-is-proved.mjs      reads GITHUB_EVENT_NAME, _PATH and GITHUB_REF
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { headline, readExpected } from "../citadel-workspace-internal-service/tests/netns/tolerate.mjs";

/** Where this commit is going, if to master, else null. */
export function towardsMaster({ name, ref, event }) {
  if (name === "pull_request") {
    if (event.pull_request.base.ref !== "master") return null;
    return event.pull_request.draft ? null : "a pull request into master that is not a draft";
  }
  if (name === "merge_group") return event.merge_group.base_ref === "refs/heads/master" ? "the merge queue of master" : null;
  return ref === "refs/heads/master" ? "master" : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: path, GITHUB_REF: ref } = process.env;
  const expected = readExpected();
  const going = towardsMaster({ name, ref, event: path ? JSON.parse(readFileSync(path, "utf8")) : {} });
  if (going && Object.keys(expected).length > 0) {
    console.log(`::error::${headline(expected)}. This is ${going}. Each one is named in citadel-workspace-internal-service/tests/netns/expected.json; keep the pull request a draft until none is left.`);
    process.exit(1);
  }
  console.log(`check-vpn-full-tunnel-is-proved: ${headline(expected)}${going ? `; this is ${going}` : "; not on its way to master"}`);
}
