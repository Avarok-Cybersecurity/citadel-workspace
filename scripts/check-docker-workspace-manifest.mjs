#!/usr/bin/env node
/**
 * The production server image builds against a SUBSTITUTE root manifest.
 *
 * `docker/workspace-server/Dockerfile` does:
 *
 *   COPY ./docker/workspace-server/Cargo.docker.toml /usr/src/app/Cargo.toml
 *
 * so the real root `Cargo.toml` — the one every developer edits — is never seen
 * by that build. Any `{ workspace = true }` dependency a member declares must
 * therefore be defined in BOTH files. Adding one to the real root alone leaves
 * the image unbuildable:
 *
 *   error inheriting `citadel_user` from workspace root manifest's
 *   `workspace.dependencies.citadel_user`
 *
 * Cargo fails there while LOADING the manifest, so `cargo clippy` never starts
 * and the failure names a dependency rather than the duplicated file that caused
 * it. It also cannot be caught by any local `cargo` command, because locally the
 * real root manifest is correct — only the image build is broken, and only in
 * CI. This happened for real: the credential-mirror guard added a
 * dev-dependency, and the production server image could not be built from that
 * commit onward.
 *
 * Dev-dependencies count. Cargo parses every dependency table when it loads a
 * member manifest, so a missing entry fails the build even though the image
 * excludes `tests/`.
 *
 * The same substitution decides which Citadel SDK the image runs: it copies the
 * root Cargo.lock, and cargo re-resolves that lock to whatever THIS manifest
 * names. So it must name the folders the root names. It once pinned an older
 * SDK commit than the root: the agent's half of a fix ran against a server
 * without its half, and a chat-level change hung for the 60 s connect timeout
 * (#393, test:reconnect-chat-level).
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';

const DOCKER_ROOT = 'docker/workspace-server/Cargo.docker.toml';
const DOCKERFILE = 'docker/workspace-server/Dockerfile';
const ROOT = 'Cargo.toml';

/** `[workspace.dependencies]` on the SDK's folder or repository: crate -> where it comes from. */
function sdkSources(manifestText) {
  const line = /^([\w-]+) = \{[^\n]*?\b((?:path|git) = "[^"]*citadel-protocol\b[^"]*")/gim;
  return new Map([...manifestText.matchAll(line)].map(([, crate, source]) => [crate, source]));
}

/** Members the Docker build actually copies in, from its own manifest. */
function workspaceMembers(manifestText) {
  const block = manifestText.match(/members\s*=\s*\[([^\]]*)\]/s);
  if (!block) return [];
  return [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

/** Keys defined directly under a `[<table>]` header. */
function definedKeys(manifestText, table) {
  const header = new RegExp(`^\\[${table.replace(/\./g, '\\.')}\\]$`, 'm');
  const section = manifestText.split(header)[1];
  if (!section) return new Set();
  const upToNextSection = section.split(/^\[/m)[0];
  return new Set(
    upToNextSection
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => line.split(/\s*=/)[0].trim())
      .filter(Boolean)
  );
}

/**
 * Package fields a member inherits (`license.workspace = true`), which Cargo
 * resolves from `[workspace.package]` — the same load-time failure:
 *
 *   error inheriting `license` from workspace root manifest's
 *   `workspace.package.license`
 */
function inheritedPackageFields(manifestText) {
  const section = manifestText.split(/^\[package\]$/m)[1];
  if (!section) return new Set();
  return new Set(
    [...section.split(/^\[/m)[0].matchAll(/^\s*([A-Za-z0-9_-]+)\s*(?:\.\s*workspace\s*=\s*true|=\s*\{\s*workspace\s*=\s*true\s*\})/gm)].map(
      (m) => m[1]
    )
  );
}

/** Every dependency a member inherits, across all dependency tables. */
function inheritedDeps(manifestText) {
  return new Set(
    [...manifestText.matchAll(/^\s*([A-Za-z0-9_-]+)\s*=\s*\{[^}]*workspace\s*=\s*true/gm)].map(
      (m) => m[1]
    )
  );
}

if (!existsSync(DOCKER_ROOT)) {
  console.error(`${DOCKER_ROOT} not found — did the production build layout change?`);
  process.exit(1);
}

const dockerRootText = readFileSync(DOCKER_ROOT, 'utf8');
const dockerfileText = readFileSync(DOCKERFILE, 'utf8');
const defined = definedKeys(dockerRootText, 'workspace.dependencies');
const definedPackage = definedKeys(dockerRootText, 'workspace.package');
// Counted so a pass says what it examined; a fixed sentence cannot be told
// apart from a scan that matched nothing. See
// check-gates-say-what-they-examined.
let members = 0;
let deps = 0;
const problems = [];

for (const member of workspaceMembers(dockerRootText)) {
  members += 1;
  // The Dockerfile swaps in a per-member manifest for some members; prefer that
  // one, since it is what the image actually loads, but only when the Dockerfile
  // really copies it over the member's: a substitute file alone changes nothing.
  const substitute = join(dirname(DOCKER_ROOT), `${member}.Cargo.docker.toml`);
  const substituted = dockerfileText.includes(`COPY ./${substitute} /usr/src/app/${member}/Cargo.toml`);
  const memberManifest = substituted ? substitute : join(member, 'Cargo.toml');
  if (!existsSync(memberManifest)) continue;

  const memberText = readFileSync(memberManifest, 'utf8');
  for (const field of inheritedPackageFields(memberText)) {
    deps += 1;
    if (!definedPackage.has(field)) {
      problems.push(`${memberManifest} inherits package \`${field}\`, which ${DOCKER_ROOT} does not define under [workspace.package]`);
    }
  }
  for (const dep of inheritedDeps(memberText)) {
    deps += 1;
    if (!defined.has(dep)) {
      problems.push(`${memberManifest} inherits \`${dep}\`, which ${DOCKER_ROOT} does not define`);
    }
  }
}

const rootSources = sdkSources(readFileSync(ROOT, 'utf8'));
const imageSources = sdkSources(dockerRootText);
if (rootSources.size === 0) problems.push(`${ROOT} names no crate of citadel-protocol/: the dependency lines moved or the pattern broke`);
for (const [crate, source] of imageSources) {
  if (source !== rootSources.get(crate)) problems.push(`${DOCKER_ROOT} takes ${crate} from ${source}; ${ROOT} from ${rootSources.get(crate) ?? 'nowhere'}`);
}

if (problems.length > 0) {
  console.error('The production server image would fail to load its manifest, or would build another SDK:\n');
  for (const p of problems) console.error(`  ${p}`);
  console.error(`\nAdd each one to [workspace.dependencies] or [workspace.package] in ${DOCKER_ROOT}, and take each SDK crate from where ${ROOT} does.`);
  process.exit(1);
}

console.log(
  `Docker manifest: ${deps} inherited dependenc(y|ies) and package field(s) across ${members} workspace member(s); ` +
    `every one is defined in the Docker root manifest, which takes its ${imageSources.size} SDK crate(s) from ${ROOT}'s folder.`,
);
