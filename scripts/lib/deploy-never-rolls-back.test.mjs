import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEPLOY_JOB, ancestry, deployDecision, deployedSha } from './deploy-never-rolls-back.mjs';
import { adoptScratchEnv, scratchGit } from './scratch-git.mjs';

adoptScratchEnv(process.env);
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'never-rolls-back-')));
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));
const { git } = scratchGit(SCRATCH);

/** m0 <- m1 (deployed) <- m2 <- m3 = master; side branches off m1. Real history, as plan's clone has it. */
function history() {
  const repo = mkdtempSync(join(SCRATCH, 'repo-'));
  git(repo, 'init', '-q', '-b', 'master');
  const commit = (name) => {
    writeFileSync(join(repo, 'f'), name);
    git(repo, 'add', 'f');
    git(repo, 'commit', '-q', '-m', name);
    return git(repo, 'rev-parse', 'HEAD');
  };
  const [m0, m1, m2] = [commit('m0'), commit('m1'), commit('m2')];
  const m3 = commit('m3');
  git(repo, 'checkout', '-q', '-b', 'side', m1);
  const side = commit('side');
  git(repo, 'checkout', '-q', 'master');
  git(repo, 'update-ref', 'refs/remotes/origin/master', m3);
  const run = (args) => {
    try {
      execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
      return 0;
    } catch (error) {
      return error.status;
    }
  };
  return { m0, m1, m2, m3, side, judge: (sha, deployed) => deployDecision({ sha, deployed, ...ancestry(run, sha, deployed) }) };
}

test('a commit older than master\'s head but newer than production deploys: a merge no longer cancels it', () => {
  const h = history();
  assert.equal(h.judge(h.m2, h.m1).proceed, true, 'older than the head m3, newer than the deployed m1');
  assert.equal(h.judge(h.m3, h.m1).proceed, true);
  assert.equal(h.judge(h.m1, h.m1).proceed, true, 'a re-run of what is deployed');
  assert.equal(h.judge(h.m3, null).proceed, true, 'nothing deployed yet');
});

test('a rollback, a side branch or an unknown production commit is refused', () => {
  const h = history();
  const rollback = h.judge(h.m0, h.m1);
  assert.equal(rollback.proceed, false);
  assert.match(rollback.reason, /older than .* in production/);
  assert.equal(h.judge(h.m1, h.m2).proceed, false, 'an in-flight older run after a newer one deployed');
  assert.match(h.judge(h.side, h.m1).reason, /not on master/);
  assert.match(h.judge(h.m3, 'f'.repeat(40)).reason, /not in master's history/);
});

test('production is the newest run whose deploy job succeeded, whatever ran after it', () => {
  const sha = (c) => c.repeat(40);
  const runs = [
    { title: `Deploy ${sha('c')}`, jobs: [{ name: 'Plan (is the agent released?)', conclusion: 'failure' }] },
    { title: `Deploy ${sha('b')}`, jobs: [{ name: DEPLOY_JOB, conclusion: 'success' }, { name: 'The site and the download agree', conclusion: 'failure' }] },
    { title: `Deploy ${sha('a')}`, jobs: [{ name: DEPLOY_JOB, conclusion: 'success' }] },
  ];
  assert.equal(deployedSha(runs), sha('b'));
  assert.equal(deployedSha(runs.slice(0, 1)), null);
  assert.throws(() => deployedSha([{ title: 'Deploy master', jobs: [{ name: DEPLOY_JOB, conclusion: 'success' }] }]), /title/);
});
