// Each producer's `types-released` dispatch reaches only its own bump workflow, and a run a
// dispatch starts but skips never shares a concurrency group with a run that bumps (a shared
// group would cancel a pending bump). Evaluates each workflow's job `if:` and concurrency group
// with the subset of GitHub's expression language they use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WORKFLOWS = { sdk: 'types-bump.yml', ilm: 'ilm-bump.yml' };

const EVENTS = {
  'dispatch sdk': { event_name: 'repository_dispatch', event: { client_payload: { producer: 'sdk' } } },
  'dispatch ilm': { event_name: 'repository_dispatch', event: { client_payload: { producer: 'ilm' } } },
  'dispatch agent': { event_name: 'repository_dispatch', event: { client_payload: { producer: 'agent' } } },
  schedule: { event_name: 'schedule', event: {} },
  workflow_dispatch: { event_name: 'workflow_dispatch', event: {} },
};

const RUNS = {
  sdk: ['dispatch sdk', 'schedule', 'workflow_dispatch'],
  ilm: ['dispatch ilm', 'schedule', 'workflow_dispatch'],
};

function evaluate(source, github) {
  const tokens = source.match(/'[^']*'|==|!=|\|\||&&|!|\(|\)|[A-Za-z_][\w.]*|\S/g);
  let i = 0;
  const take = (t) => (tokens[i] === t ? (i++, true) : false);
  const primary = () => {
    const t = tokens[i++];
    if (t === '(') {
      const v = or();
      assert.ok(take(')'), `unbalanced parenthesis in: ${source}`);
      return v;
    }
    if (t.startsWith("'")) return t.slice(1, -1);
    assert.match(t, /^github(\.\w+)+$/, `unsupported token '${t}' in: ${source}`);
    return t.split('.').slice(1).reduce((o, k) => (o == null ? null : o[k] ?? null), github);
  };
  const equal = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b);
  const cmp = () => {
    const a = primary();
    if (take('==')) return equal(a, primary());
    if (take('!=')) return !equal(a, primary());
    return a;
  };
  const unary = () => (take('!') ? !unary() : cmp());
  const and = () => { let v = unary(); while (take('&&')) { const r = unary(); v = v ? r : v; } return v; };
  const or = () => { let v = and(); while (take('||')) { const r = and(); v = v ? v : r; } return v; };
  const value = or();
  assert.equal(i, tokens.length, `trailing tokens in: ${source}`);
  return value;
}

function routing(file) {
  const text = readFileSync(new URL(`../workflows/${file}`, import.meta.url), 'utf8');
  const condition = text.match(/^ {4}if: (.+)$/m)?.[1];
  const group = text.match(/^concurrency:\n {2}group: (.+)$/m)?.[1];
  assert.ok(condition, `${file}: no job-level if:`);
  assert.ok(group, `${file}: no workflow-level concurrency group`);
  return {
    runs: (github) => Boolean(evaluate(condition, github)),
    group: (github) => group.replace(/\$\{\{(.+?)\}\}/g, (_, e) => String(evaluate(e, github) ?? '')),
  };
}

for (const [producer, file] of Object.entries(WORKFLOWS)) {
  const { runs, group } = routing(file);

  test(`${file} runs on exactly its own producer, the nightly and a manual run`, () => {
    const ran = Object.keys(EVENTS).filter((name) => runs(EVENTS[name]));
    assert.deepEqual(ran, RUNS[producer]);
  });

  test(`${file}: no skipped run shares a concurrency group with a run that bumps`, () => {
    const bumping = new Set(RUNS[producer].map((name) => group(EVENTS[name])));
    for (const name of Object.keys(EVENTS).filter((n) => !RUNS[producer].includes(n))) {
      assert.ok(!bumping.has(group(EVENTS[name])), `${name} enters ${group(EVENTS[name])}`);
    }
  });
}
