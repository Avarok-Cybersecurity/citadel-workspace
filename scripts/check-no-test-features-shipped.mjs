#!/usr/bin/env node
/**
 * No shipped binary may be built with a test-only cargo feature.
 *
 * `citadel-workspace-server-kernel/tests/common` is a workspace MEMBER, and it
 * pulls citadel_sdk with `features = ["localhost-testing"]`. Cargo unifies
 * features across the selected package set, so a workspace-wide
 * `cargo build --release --bin X` compiles that feature into X.
 *
 * At the pinned SDK revision that is not a logging switch. It replaces the
 * NAT-traversal config encryption with identity functions ("In localhost-testing
 * mode, encryption is disabled"), skips STUN probing entirely, binds UDP to
 * loopback, and reports NatType::offline(). P2P then works in the dev compose
 * stack and cannot traverse a real NAT in production — with no error anywhere.
 *
 * The workspace-server image already avoided this via a Cargo.docker.toml that
 * excludes tests/common; the internal-service image did not, which is the
 * fixed-in-one-place shape this repo keeps producing. Hence a check rather
 * than a second one-off.
 *
 * A production Dockerfile must therefore either scope the build with `-p` or
 * supply a workspace override that excludes the test-support member.
 */
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const DOCKERFILES = [
  'docker/internal-service/Dockerfile',
  'docker/workspace-server/Dockerfile',
];

// Members that enable a test-only feature and must not be in a shipped build.
const TEST_MEMBERS = ['citadel-workspace-server-kernel/tests/common'];

// Counted so a pass says what it examined; a fixed sentence cannot be told
// apart from a scan that matched nothing. See
// check-gates-say-what-they-examined.
let filesRead = 0;
let buildLines = 0;
const problems = [];

for (const file of DOCKERFILES) {
  filesRead += 1;
  if (!existsSync(file)) continue;
  const text = readFileSync(file, 'utf8');

  // Every release build in the file.
  const builds = [...text.matchAll(/^RUN\s+cargo\s+build[^\n]*--release[^\n]*$/gm)].map((m) => m[0]);
  if (builds.length === 0) continue;

  // A workspace override that drops the test member is the alternative remedy.
  const overrideMatch = /COPY\s+\S*(Cargo\.docker\.toml)\s/.exec(text);
  let overrideExcludes = false;
  if (overrideMatch && existsSync(`docker/${file.split('/')[1]}/Cargo.docker.toml`)) {
    const override = readFileSync(`docker/${file.split('/')[1]}/Cargo.docker.toml`, 'utf8');
    overrideExcludes = TEST_MEMBERS.every((m) => !override.includes(m));
  }

  for (const build of builds) {
    buildLines += 1;
    const scoped = /\s-p\s+\S/.test(build);
    if (!scoped && !overrideExcludes) {
      problems.push(
        `${file}\n      ${build.trim()}\n` +
          '      → neither scoped with `-p` nor built against a workspace override that\n' +
          '        excludes the test-support member, so localhost-testing is unified in.',
      );
    }
  }
}

// The VPN helper's `fake-os` feature serves the real engine over a machine that is only recorded,
// and admits any caller running as the same user: the agent's end-to-end tests enable it, as a
// dev-dependency. A normal dependency, a feature that forwards to it, the helper's own default,
// or a release build that names it or every feature would put it in a shipped helper.
const HELPER = 'citadel-vpn-helper';
const FAKE = 'fake-os';
const tracked = (pattern) =>
  execFileSync('git', ['ls-files', '-z', '--', pattern], { encoding: 'utf8' }).split('\0').filter(Boolean);
let manifestsRead = 0;
for (const file of tracked('*Cargo.toml')) {
  manifestsRead += 1;
  let section = '';
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    const header = /^\s*\[([^\]]+)\]/.exec(line);
    if (header) section = header[1].trim();
    const where = `${file}:${i + 1}`;
    const dev = /(^|\.)dev-dependencies(\.|$)/.test(section);
    if (section === 'features' && (line.includes(`${HELPER}/${FAKE}`) || line.includes(`${HELPER}?/${FAKE}`))) {
      problems.push(`${where}\n      ${line.trim()}\n      → a feature forwards to the helper's ${FAKE}.`);
    }
    if (section === 'features' && file.endsWith(`${HELPER}/Cargo.toml`) && /^\s*default\s*=/.test(line) && line.includes(FAKE)) {
      problems.push(`${where}\n      ${line.trim()}\n      → the helper enables ${FAKE} by default.`);
    }
    const names = line.includes(HELPER) || section.endsWith(`.${HELPER}`);
    if (names && line.includes(`"${FAKE}"`) && !dev && section !== 'features') {
      problems.push(`${where}\n      ${line.trim()}\n      → ${FAKE} enabled outside [dev-dependencies] (section [${section}]).`);
    }
  });
}
const RELEASE_SOURCES = [...tracked('.github/workflows/*.yml'), ...tracked('scripts/*.sh'), ...tracked('*Dockerfile')];
let releaseLines = 0;
for (const file of RELEASE_SOURCES) {
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (!/cargo\s+(build|install)\b/.test(line) || !line.includes('--release')) return;
    releaseLines += 1;
    if (line.includes(FAKE) || line.includes('--all-features')) {
      problems.push(`${file}:${i + 1}\n      ${line.trim()}\n      → a release build enables ${FAKE} (or every feature).`);
    }
  });
}

if (problems.length > 0) {
  console.error('A shipped binary may be compiled with a test-only feature:\n');
  for (const p of problems) console.error(`  ${p}\n`);
  console.error('Scope the build (`cargo build --release -p <package> --bin <bin>`) or copy a');
  console.error('Cargo.docker.toml that omits the test-support member, as workspace-server does.');
  process.exit(1);
}

console.log(
  `Test features: ${buildLines} cargo build line(s) across ${filesRead} Dockerfile(s); ` +
    `${manifestsRead} Cargo.toml file(s) and ${releaseLines} release build line(s) for the helper's ${FAKE}; ` +
    'none builds a shipped binary with a test-only feature.',
);
