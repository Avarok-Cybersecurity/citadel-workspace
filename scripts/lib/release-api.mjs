// The GitHub REST calls deploy.yml's release scripts make (agent-release-tag.mjs,
// agent-release-promote.mjs), through `gh api`. GH_TOKEN must be set by the caller.
import { execFileSync } from "node:child_process";

export function gh(args) {
  return execFileSync("gh", ["api", "-H", "Accept: application/vnd.github+json", ...args], {
    encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"],
  });
}

/** The API's JSON, or null on a 404 (and only on a 404). */
export function read(path) {
  try {
    return JSON.parse(gh([path]));
  } catch (error) {
    if (/HTTP 404/.test(String(error.stderr))) return null;
    throw new Error(`gh api ${path}: ${String(error.stderr || error.message).split("\n")[0]}`);
  }
}

/** A required environment variable; absent or empty throws. */
export function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
