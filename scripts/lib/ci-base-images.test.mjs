/** Which images CI pulls from Docker Hub, and which GHCR copies nothing makes (lib/ci-base-images.mjs). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOT_PULLED_BY_CI, baseImageOffences, commandImages, isDockerHub, pulledImages } from './ci-base-images.mjs';

const D = 'sha256:' + 'a'.repeat(64);
const E = 'sha256:' + 'b'.repeat(64);
const COPY = `ghcr.io/avarok-cybersecurity/ci-base/postgres:latest@${D}`;
const WORKFLOW = `        env:\n          SOURCES: |\n            docker.io/postgres:latest@${D}\n`;
// Every exemption named once, so the "listed but unused" rule stays quiet in the other cases.
const LISTED = { 'docker-compose.x.yml': [...NOT_PULLED_BY_CI.keys()].map((r) => `    image: ${r}`).join('\n') };
const whys = (path, text) => baseImageOffences({ ...LISTED, [path]: text }, WORKFLOW).map((o) => o.why);
const job = (steps) => `jobs:\n  t:\n    runs-on: ubuntu-24.04\n    steps:\n${steps}`;

test('the GHCR copy the workflow makes, by the same digest, is no offence anywhere', () => {
  assert.deepEqual(whys('ci/Dockerfile', `FROM ${COPY} AS db\n`), []);
  assert.deepEqual(whys('.github/workflows/w.yml', job(`      - run: |\n          docker run --detach --name pg \\\n            --health-cmd 'pg_isready -U postgres' \\\n            ${COPY}\n`)), []);
  assert.deepEqual(whys('ci/compose.yml', `services:\n  db:\n    image: ${COPY}\n`), []);
});

test('a Docker Hub image is an offence in a Dockerfile, a docker run, a service and a compose file', () => {
  assert.match(whys('ci/Dockerfile', `FROM rustlang/rust:nightly@${D} AS builder\n`)[0], /pulls from Docker Hub/);
  assert.match(whys('ci/Dockerfile', '# syntax=docker/dockerfile:1.9\nFROM scratch\n')[0], /pulls from Docker Hub/);
  assert.match(whys('.github/workflows/w.yml', job("      - run: |\n          docker run --detach -p 5432:5432 -e A=b \\\n            --health-cmd 'pg_isready -h 127.0.0.1' \\\n            postgres:latest\n"))[0], /postgres:latest pulls|pulls from Docker Hub/);
  assert.match(whys('.github/workflows/w.yml', `jobs:\n  t:\n    services:\n      db:\n        image: mysql:8.0\n`)[0], /pulls from Docker Hub/);
  assert.match(whys('ci/compose.yml', 'services:\n  turn:\n    image: coturn/coturn:4.6.1-debian\n')[0], /pulls from Docker Hub/);
  assert.match(whys('scripts/smoke.sh', 'docker pull -q --platform linux/amd64 debian:12\n')[0], /pulls from Docker Hub/);
});

test('an action that starts its own Docker Hub container is an offence', () => {
  assert.match(whys('.github/workflows/w.yml', job('      - uses: supercharge/redis-github-action@1.8.1\n'))[0], /starts a container from Docker Hub itself/);
});

test('a GHCR copy by another digest, or with none, is an offence', () => {
  assert.match(whys('ci/Dockerfile', `FROM ghcr.io/avarok-cybersecurity/ci-base/postgres:latest@${E}\n`)[0], /is not a copy/);
  assert.match(whys('scripts/s.sh', 'IMAGES=(ghcr.io/avarok-cybersecurity/ci-base/postgres:latest)\n')[0], /without its digest/);
});

test('an exemption nothing names any more is an offence', () => {
  const refs = baseImageOffences({ 'ci/Dockerfile': `FROM ${COPY}\n` }, WORKFLOW).map((o) => o.ref);
  assert.deepEqual(refs.sort(), [...NOT_PULLED_BY_CI.keys()].sort());
});

test('stages, build args, variables, comments, matrix keys and other registries are not Docker Hub pulls', () => {
  assert.deepEqual(pulledImages('FROM rust:1.92.0 AS builder\nFROM builder AS dev\nFROM ${BASE}\n'), ['rust:1.92.0']);
  assert.deepEqual(commandImages('# docker run busybox\ndocker run --rm "$image" x\ndocker run -d --name "$n" ${{ matrix.env }} "$IMAGE"\n'), []);
  assert.deepEqual(whys('.github/workflows/w.yml', 'strategy:\n  matrix:\n    include:\n      - image: server\n'), []);
  assert.equal(isDockerHub('ghcr.io/x/y:1'), false);
  assert.equal(isDockerHub('localhost:5000/y'), false);
  assert.equal(isDockerHub('library/rust:1'), true);
});
