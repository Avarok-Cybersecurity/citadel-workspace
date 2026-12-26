/** Which jobs pull from Docker Hub without logging in first (lib/docker-hub-login.mjs). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dockerHubOffences, jobsOf } from './docker-hub-login.mjs';

const LOGIN = `      - uses: ./.github/actions/docker-hub-login
        with:
          as: our-account
          username: \${{ secrets.DOCKERHUB_USERNAME }}
          token: \${{ secrets.DOCKERHUB_TOKEN }}
`;
const workflow = (steps, on = 'on:\n  pull_request:\n') => `name: W
${on}
jobs:
  build:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
${steps}`;
const SCRIPTS = {
  'scripts/pulls.sh': 'set -e\ndocker compose -f x.yml up --build\n',
  'scripts/mentions.sh': '# docker pull busybox\necho scripts/pulls.sh\n',
  '.github/actions/smoke/action.yml': 'runs:\n  using: composite\n  steps:\n    - run: ./scripts/pulls.sh\n      shell: bash\n',
};
const read = (path) => SCRIPTS[path] ?? null;
const whys = (workflows) => dockerHubOffences(workflows, read).offences.map((o) => o.why);

test('a job that pulls with no login before it is an offence; with one before it, none', () => {
  const pull = '      - run: docker compose -f ci.yml up --build\n';
  assert.match(whys({ 'w.yml': workflow(pull) })[0], /job 'build' pulls from Docker Hub with no/);
  assert.deepEqual(whys({ 'w.yml': workflow(LOGIN + pull) }), []);
  assert.match(whys({ 'w.yml': workflow(pull + LOGIN) })[0], /pulls from Docker Hub with no/, 'a login after the pull is too late');
});

test('every way of pulling counts, and a comment or a compose teardown does not', () => {
  for (const step of [
    '      - run: docker pull node:20\n',
    '      - run: docker build -t x .\n',
    '      - run: docker buildx imagetools create -t a b\n',
    '      - uses: docker/build-push-action@v6\n',
    '      - uses: docker://alpine:3\n',
    '      - run: ./scripts/pull-base-images.sh\n',
    '      - run: bash scripts/pulls.sh\n',
    '      - uses: ./.github/actions/smoke\n',
  ]) assert.equal(whys({ 'w.yml': workflow(step) }).length, 1, step);
  for (const step of [
    '      # docker pull node:20\n      - run: echo\n',
    '      - run: docker compose -f ci.yml down -v\n',
    '      - run: bash scripts/mentions.sh\n',
    '      - run: bash scripts/absent.sh\n',
  ]) assert.deepEqual(whys({ 'w.yml': workflow(step) }), [], step);
  assert.equal(dockerHubOffences({ 'w.yml': workflow('      - run: echo\n') }, read).pulling, 0);
});

test('the login passes both secrets as our account, or is a stranger on purpose', () => {
  const pull = '      - run: docker pull node:20\n';
  const without = LOGIN.replace(/ {10}token:.*\n/, '');
  assert.match(whys({ 'w.yml': workflow(without + pull) })[0], /without as: our-account and both secrets/);
  const stranger = '      - uses: ./.github/actions/docker-hub-login\n        with:\n          as: a-stranger\n';
  assert.deepEqual(whys({ 'w.yml': workflow(stranger + pull) }), []);
  const unknown = stranger.replace('a-stranger', 'anyone');
  assert.match(whys({ 'w.yml': workflow(unknown + pull) })[0], /without as: our-account/);
});

test('a called workflow that logs in gets the secrets from every caller, declared by name', () => {
  const callee = workflow(LOGIN + '      - run: docker pull node:20\n', 'on:\n  workflow_call:\n');
  const declared = workflow(LOGIN + '      - run: docker pull node:20\n',
    'on:\n  workflow_call:\n    secrets:\n      DOCKERHUB_USERNAME:\n        required: false\n      DOCKERHUB_TOKEN:\n        required: false\n');
  const caller = (secrets) => `on:\n  push:\njobs:\n  suite:\n    uses: ./.github/workflows/callee.yml\n${secrets}`;
  const named = '    secrets:\n      DOCKERHUB_USERNAME: ${{ secrets.DOCKERHUB_USERNAME }}\n      DOCKERHUB_TOKEN: ${{ secrets.DOCKERHUB_TOKEN }}\n';

  assert.deepEqual(whys({ '.github/workflows/callee.yml': declared, 'c.yml': caller(named) }), []);
  assert.deepEqual(whys({ '.github/workflows/callee.yml': callee, 'c.yml': caller('    secrets: inherit\n') }), []);
  const silent = whys({ '.github/workflows/callee.yml': declared, 'c.yml': caller('') });
  assert.match(silent[0], /job 'suite' calls callee\.yml, which logs in to Docker Hub, without passing/);
  const undeclared = whys({ '.github/workflows/callee.yml': callee, 'c.yml': caller(named) });
  assert.match(undeclared[0], /declares no DOCKERHUB_USERNAME and DOCKERHUB_TOKEN/);
});

test('a service or job container needs credentials of its own', () => {
  const services = `on:\n  push:\njobs:\n  db:\n    runs-on: ubuntu-24.04\n    services:\n      pg:\n        image: postgres:17\n    steps:\n      - run: echo\n`;
  assert.match(whys({ 'w.yml': services })[0], /a services pulled before its first step/);
  const credentialed = services.replace('        image: postgres:17\n', '        image: postgres:17\n        credentials:\n          username: u\n');
  assert.deepEqual(whys({ 'w.yml': credentialed }), []);
});

test('jobs are split at two-space keys under jobs:, with their first line', () => {
  const jobs = jobsOf('on:\n  push:\njobs:\n  a:\n    runs-on: x\n  b: # note\n    runs-on: y\n');
  assert.deepEqual(jobs.map((j) => [j.name, j.line]), [['a', 4], ['b', 6]]);
});
