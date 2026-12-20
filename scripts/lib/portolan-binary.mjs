/**
 * portolan, built from its public repository at the commit deploy/ports/portolan.rev names, into
 * target/portolan/<rev>/ (CI caches that directory by the rev). Nothing is published or vendored:
 * the rev is the single source for which portolan Citadel's gates run.
 */
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export const PORTOLAN_REPO = "https://github.com/Avarok-Cybersecurity/portolan";

export function portolanRev(root) {
  const rev = readFileSync(join(root, "deploy/ports/portolan.rev"), "utf8").trim();
  if (!/^[0-9a-f]{40}$/.test(rev)) throw new Error(`deploy/ports/portolan.rev must be one full commit id, not ${JSON.stringify(rev)}`);
  return rev;
}

/** The binary's path, building it first when this rev has not been built here. */
export function portolanBinary(root) {
  const rev = portolanRev(root);
  const dir = join(root, "target", "portolan", rev);
  const bin = join(dir, "bin", process.platform === "win32" ? "portolan.exe" : "portolan");
  if (!existsSync(bin)) {
    console.log(`building portolan ${rev} from ${PORTOLAN_REPO} into ${dir}`);
    const r = spawnSync("cargo", ["install", "--locked", "--git", PORTOLAN_REPO, "--rev", rev, "--root", dir, "portolan-cli"], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`cargo install of portolan ${rev} failed (${r.error?.message ?? r.status ?? r.signal})`);
  }
  return bin;
}

/** Runs portolan; a spawn failure throws, an exit status is the caller's to judge. */
export function runPortolan(bin, args, cwd) {
  const r = spawnSync(bin, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
