/**
 * Loaded into a gate (`NODE_OPTIONS=--import`, set by read-trace.mjs) and into every node process
 * it starts: notes what each reads, one log per process. A log without its last line means a
 * process that was killed, and its gate is then keyed on the whole tree.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import workers from 'node:worker_threads';
import { delimiter, isAbsolute, join, relative, basename, resolve } from 'node:path';
import { traceFs } from './read-trace-fs.mjs';
import { dependenciesOf } from './read-trace-spawn.mjs';

const { PREFLIGHT_READ_TRACE: dir, PREFLIGHT_READ_TRACE_ROOT: root } = process.env;
if (dir && root) {
  const log = join(dir, `${process.pid}-${randomUUID()}.jsonl`);
  // The originals, before traceFs wraps them: this file's own reads are not the gate's.
  const { appendFileSync, closeSync, openSync, readSync, statSync } = fs;
  appendFileSync(log, '["start"]\n');
  const notes = new Set();
  let ended = false;
  const write = (row) => {
    const line = JSON.stringify(row);
    if (notes.has(line)) return;
    notes.add(line);
    if (ended) appendFileSync(log, `${line}\n`);
  };
  const heard = (kind, path) => {
    const rel = relative(root, path);
    if (!rel.startsWith('..') && !isAbsolute(rel)) write([kind, rel]);
  };
  traceFs(heard);

  const onPath = (file, env) => (file.includes('/') ? [resolve(file)] : (env.PATH ?? '').split(delimiter).map((d) => join(d, file)));
  const runsNode = (env) => (file) => {
    if (basename(file) === 'node') return true;
    for (const path of onPath(file, env)) {
      try {
        if (!statSync(path).isFile()) continue;
        const fd = openSync(path, 'r');
        const head = Buffer.alloc(64);
        readSync(fd, head, 0, 64, 0);
        closeSync(fd);
        return /^#!.*\bnode\b/.test(head.toString('latin1'));
      } catch { /* not in this PATH directory */ }
    }
    return false;
  };
  const started = (file, args, options) => {
    const env = options.env ?? process.env;
    const traced = env.PREFLIGHT_READ_TRACE === dir && env.PREFLIGHT_READ_TRACE_ROOT === root && (env.NODE_OPTIONS ?? '').includes('read-trace-preload.mjs');
    const cwd = options.cwd instanceof URL ? options.cwd.pathname : resolve(options.cwd ?? '.');
    const found = options.shell
      ? dependenciesOf({ root, file: 'sh', args: ['-c', [file, ...args].join(' ')], cwd, traced, isNode: runsNode(env) })
      : dependenciesOf({ root, file, args, cwd, traced, isNode: runsNode(env) });
    for (const d of found) {
      if (['content', 'tree', 'tree-listing'].includes(d.kind)) heard(d.kind, d.path);
      else write([d.kind, d.specs ?? d.path ?? '']);
    }
  };
  // spawn, exec, execFile and fork all start their child here.
  const { ChildProcess } = childProcess;
  const spawn = ChildProcess.prototype.spawn;
  ChildProcess.prototype.spawn = function (options) {
    const env = Object.fromEntries((options.envPairs ?? []).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));
    started(options.file, (options.args ?? []).slice(1), { cwd: options.cwd, env });
    return Reflect.apply(spawn, this, [options]);
  };
  for (const name of ['spawnSync', 'execFileSync', 'execSync']) {
    const original = childProcess[name];
    childProcess[name] = function (file, ...rest) {
      const args = Array.isArray(rest[0]) ? rest[0] : [];
      const options = (Array.isArray(rest[0]) ? rest[1] : rest.find((r) => r && typeof r === 'object')) ?? {};
      started(file, args.map(String), name === 'execSync' ? { ...options, shell: true } : options);
      return Reflect.apply(original, this, [file, ...rest]);
    };
  }
  // A worker is not reached by --import before it runs, so what it reads is not known.
  workers.Worker = class extends workers.Worker {
    constructor(...args) { write(['world', 'a worker thread']); super(...args); }
  };
  // Native code reads files unheard. Installed packages' add-ons included: what they open is not known.
  const { dlopen } = process;
  process.dlopen = function (...args) { write(['world', `add-on ${basename(String(args[1]))}`]); return Reflect.apply(dlopen, this, args); };
  syncBuiltinESMExports();
  process.on('exit', () => {
    // Node's own loader reads modules through fs.promises, so they are heard above. Should a Node stop
    // doing that, the script this process ran would be missing here. (`node --test` itself loads none.)
    const ran = process.argv[1] && resolve(process.argv[1]);
    const rel = ran && relative(root, ran);
    const loads = rel && !rel.startsWith('..') && !rel.includes('node_modules') && !process.execArgv.includes('--test');
    if (loads && !notes.has(JSON.stringify(['content', rel]))) write(['world', 'this Node loads modules unheard']);
    ended = true;
    appendFileSync(log, `${[...notes, '["end"]'].join('\n')}\n`);
  });
}
