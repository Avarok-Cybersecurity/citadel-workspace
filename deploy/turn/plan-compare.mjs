/** Two sets of files compared by name, with a unified diff of each difference (plan.mjs, plan-vpn-proof.mjs). */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** `[{name, status, diff}]` for every name in either set: added, removed, changed or same. */
export function compare(before, after) {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return names.map((name) => {
    const [a, b] = [before[name], after[name]];
    const status = a === undefined ? "added" : b === undefined ? "removed" : a === b ? "same" : "changed";
    return { name, status, diff: status === "same" ? "" : unified(name, a ?? "", b ?? "") };
  });
}

function unified(name, a, b) {
  const dir = mkdtempSync(join(tmpdir(), "citadel-plan-"));
  try {
    writeFileSync(join(dir, "a"), a);
    writeFileSync(join(dir, "b"), b);
    const out = spawnSync("diff", ["-u", "--label", `before/${name}`, "--label", `after/${name}`, join(dir, "a"), join(dir, "b")], { encoding: "utf8" });
    return out.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
