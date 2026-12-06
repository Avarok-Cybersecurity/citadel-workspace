#!/usr/bin/env node
// Runs a command with the GitHub credentials CI hands its step -- GH_TOKEN and GITHUB_REPOSITORY --
// taken from this person's own `gh` sign-in where they are not already set. The token goes into the
// child's environment and nowhere else: it is never printed or written.
//
//   node scripts/with-github-sign-in.mjs node scripts/agent-release-state.mjs --pr
//
// Where `gh` cannot supply them (not installed, not signed in), it fails, naming the command: a
// gate that cannot run is said, loudly, never skipped in a quiet line (lib/preflight-plan.mjs).
import { execFileSync, spawnSync } from "node:child_process";

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  console.error("usage: with-github-sign-in.mjs <command> [args...]");
  process.exit(2);
}
const command = [cmd, ...args].join(" ");

function fromGh(argv, what) {
  try {
    return execFileSync("gh", argv, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30_000 }).trim();
  } catch (error) {
    const why = error.code === "ENOENT" ? "gh is not installed" : "gh could not answer (run `gh auth login`, or check the network)";
    console.error([
      "",
      `!!! NOT RUN: ${command}`,
      `!!! It needs ${what}, and ${why}.`,
      "!!! CI runs it with the run's token; until it runs here, this push is not judged by it.",
      "",
    ].join("\n"));
    process.exit(1);
  }
}

const env = { ...process.env };
if (!env.GH_TOKEN) env.GH_TOKEN = fromGh(["auth", "token"], "a GitHub token to read the published releases");
if (!env.GITHUB_REPOSITORY) env.GITHUB_REPOSITORY = fromGh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], "the repository's name");
const child = spawnSync(cmd, args, { stdio: "inherit", env });
if (child.error) throw child.error;
process.exit(child.status ?? 1);
