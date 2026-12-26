/**
 * portolan, built from its public repository at the commit deploy/ports/portolan.rev names. In CI
 * into target/portolan/<rev>/ (cached there by the rev); on a person's machine into one directory all
 * their worktrees share, since a build takes minutes and every new worktree used to make its own.
 * Nothing is published or vendored: the rev is the single source for which portolan the gates run.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const PORTOLAN_REPO = "https://github.com/Avarok-Cybersecurity/portolan";

export function portolanRev(root) {
  const rev = readFileSync(join(root, "deploy/ports/portolan.rev"), "utf8").trim();
  if (!/^[0-9a-f]{40}$/.test(rev)) throw new Error(`deploy/ports/portolan.rev must be one full commit id, not ${JSON.stringify(rev)}`);
  return rev;
}

/** Where a rev's build is kept. @param {{ root: string, rev: string, ci: boolean, home: string }} at */
export const portolanDir = ({ root, rev, ci, home }) => (ci ? join(root, "target", "portolan", rev) : join(home, ".cache", "citadel-portolan", rev));

/** The binary's path, building it first when this rev has not been built here. */
export function portolanBinary(root) {
  const rev = portolanRev(root);
  const dir = portolanDir({ root, rev, ci: process.env.CI !== undefined, home: homedir() });
  const name = join("bin", process.platform === "win32" ? "portolan.exe" : "portolan");
  const bin = join(dir, name);
  if (existsSync(bin)) return bin;
  console.log(`building portolan ${rev} from ${PORTOLAN_REPO} into ${dir}`);
  mkdirSync(dirname(dir), { recursive: true });
  // Built beside, then moved whole: another worktree may be building it, or about to run it.
  const building = mkdtempSync(`${dir}.building-`);
  try {
    const r = spawnSync("cargo", ["install", "--locked", "--git", PORTOLAN_REPO, "--rev", rev, "--root", building, "portolan-cli"], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`cargo install of portolan ${rev} failed (${r.error?.message ?? r.status ?? r.signal})`);
    try {
      renameSync(building, dir);
    } catch (error) {
      if (!existsSync(bin)) throw error;
    }
  } finally {
    rmSync(building, { recursive: true, force: true });
  }
  return bin;
}

/** Runs portolan; a spawn failure throws, an exit status is the caller's to judge. */
export function runPortolan(bin, args, cwd) {
  const r = spawnSync(bin, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
