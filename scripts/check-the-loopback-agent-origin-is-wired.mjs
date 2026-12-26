#!/usr/bin/env node
/**
 * The hosted UI's one off-origin socket is wired end to end, or not claimed.
 *
 * A page served from work.example.com must open a socket to the agent on the
 * VISITOR'S OWN machine — `https://127.0.0.1:12345` (WebTransport), and while the BRIDGE lasts also
 * `wss://local.avarok.net:12345`. Each needs three things to agree, in three files:
 *
 *   1. `index.html` carries `<meta name="citadel-loopback-agent" content="">`,
 *      which the app reads to decide what to dial.
 *   2. `nginx.conf.template` fills that meta in AND names the same origin in
 *      `connect-src`, because a page that dials what its own policy forbids
 *      fails with a console error and no other symptom.
 *   3. `Dockerfile` lists the variable in `NGINX_ENVSUBST_FILTER`, or nginx
 *      serves the literal `${LOOPBACK_AGENT_ORIGIN}` to browsers — the filter
 *      is an allowlist, and a variable missing from it is not substituted.
 *
 * WRITTEN BECAUSE IT HAPPENED, and because of how it was found. `index.html`
 * described this mechanism in a comment — "filled in by the hosting nginx when
 * the operator publishes a loopback agent origin (LOOPBACK_AGENT_ORIGIN)" — and
 * that string appeared EXACTLY ONCE in the entire repository: in the comment.
 * No template substituted it, no CSP admitted it, no entrypoint validated it.
 *
 * The live site worked anyway, because it was running an image built by hand
 * from a branch that was never merged. So the tree could not build an image
 * that served its own production deployment: anything published from it would
 * have shipped an empty meta tag and a `connect-src 'self'` that forbids the
 * agent, which is a silent and total outage for every user — and the page would
 * have looked fine until someone tried to sign in.
 *
 * A feature wired from one end is this repository's most productive defect
 * class. This one was wired from zero ends and documented as though it were
 * finished.
 */
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const VAR = 'LOOPBACK_AGENT_ORIGIN';

/**
 * Each hosted-page socket to the visitor's own agent, wired the same way: the loopback
 * WebTransport origin (required on a hosted deployment), and the BRIDGE's wss origin (may be empty; removing
 * the bridge deletes its entry here). Each names the page's own shape regex, which the container's
 * validator must agree with exactly (check 7).
 */
const WIRED = [
  {
    VAR, META: 'citadel-loopback-agent', SAMPLE: 'https://127.0.0.1:12345',
    shape: { paths: ['citadel-workspaces/src/lib/websocket-service/resolve-url.ts', 'src/lib/websocket-service/resolve-url.ts'], name: 'LOOPBACK_ORIGIN_SHAPE' },
    probes: ['https://127.0.0.1:12345', 'https://localhost:12345', 'https://127.0.0.2:12345', 'https://127.0.0.1:12345/citadel-agent/v1', 'https://127.0.0.1', 'https://127.0.0.1:0', 'ws://127.0.0.1:12345', 'wss://local.example.com:12345', 'https://127.0.0.1.evil.example:12345'],
  },
  {
    VAR: 'LOOPBACK_BRIDGE_ORIGIN', META: 'citadel-loopback-bridge', SAMPLE: 'wss://local.example.com:12345',
    shape: { paths: ['citadel-workspaces/src/lib/websocket-service/loopback-bridge.ts', 'src/lib/websocket-service/loopback-bridge.ts'], name: 'BRIDGE_ORIGIN_SHAPE' },
    probes: ['wss://local.example.com:12345', 'wss://Local.Example.com:12345', 'wss://local_agent.example:12345', 'wss://local.example.com:12345/path', 'ws://local.example.com:12345', 'wss://local.example.com', 'ws://127.0.0.1:12345'],
  },
];

const files = {
  index: 'citadel-workspaces/index.html',
  nginx: 'docker/ui/nginx.conf.template',
  dockerfile: 'docker/ui/Dockerfile',
  validator: 'docker/ui/16-validate-runtime-vars.sh',
};

const problems = [];
const read = (key) => {
  try {
    return readFileSync(files[key], 'utf8');
  } catch (error) {
    problems.push(`${files[key]} could not be read: ${String(error).split('\n')[0]}`);
    return '';
  }
};

const index = read('index');
const nginx = read('nginx');
const dockerfile = read('dockerfile');
const validator = read('validator');
const filter = /NGINX_ENVSUBST_FILTER=\^\(([^)]*)\)\$/.exec(dockerfile);
if (!filter) problems.push(`${files.dockerfile}: no NGINX_ENVSUBST_FILTER found — this check cannot tell what is substituted.`);
const ALLOWED = filter ? filter[1].split('|') : [];
const render = (env) =>
  nginx.replace(/\$\{([A-Z_]+)\}/g, (whole, name) =>
    (ALLOWED.includes(name) ? (env[name] ?? '') : whole));
// CITADEL_TENANT_DOMAIN: the image's own value (docker/ui/Dockerfile ENV), so only the probe varies.
const BASE_ENV = { AGENT_UPSTREAM: '127.0.0.1:12345', WS_PROXY_ENABLED: '0', LISTEN_ADDR: '0.0.0.0', CITADEL_TENANT_DOMAIN: 'work.avarok.net' };
const connectSrc = (conf) => (/^\s*default\s+"([^"]+)";/m.exec(conf)?.[1] ?? '').match(/connect-src[^;]*/)?.[0] ?? '';
const sources = (directive) => directive.split(/\s+/).filter(Boolean);

for (const { VAR: V, META, SAMPLE, shape, probes } of WIRED) {
  // 1. The page has somewhere to put the answer.
  if (!new RegExp(`name="${META}"`).test(index)) {
    problems.push(`${files.index}: no <meta name="${META}"> for ${V} to be written into.`);
  }
  // 2a. nginx fills it in, quoting the meta the page actually ships.
  if (!new RegExp(`sub_filter\\s+'name="${META}" content=""'`).test(nginx)) {
    problems.push(`${files.nginx}: no sub_filter fills <meta name="${META}">, so the page never learns ${V}.`);
  }
  // 2b. and the policy admits it: a page that dials what its policy forbids fails with a console error only.
  if (!connectSrc(nginx).includes(`\${${V}}`)) {
    problems.push(`${files.nginx}: connect-src does not admit \${${V}}.`);
  }
  // 3. envsubst is an allowlist; absence means the literal is served.
  if (filter && !ALLOWED.includes(V)) {
    problems.push(`${files.dockerfile}: NGINX_ENVSUBST_FILTER does not list ${V}, so nginx serves the literal \${${V}}. Filter is: ${filter[1]}`);
  }
  // 4. An operator's typo fails at start-up. A WORD BOUNDARY: a substring is satisfied by a
  // different variable that merely starts with this name (the negative control renamed it to
  // `LOOPBACK_AGENT_ORIGINX` and the `includes` version stayed green).
  if (!new RegExp(`\\b${V}\\b`).test(validator)) {
    problems.push(`${files.validator}: ${V} is not validated; it lands in a CSP directive and an HTML attribute.`);
  }
  // 5. And it RENDERS, into the policy and the page; empty leaves exactly the policy minus it.
  const hosted = render({ ...BASE_ENV, ...Object.fromEntries(WIRED.map((w) => [w.VAR, w.SAMPLE])) });
  const without = render({ ...BASE_ENV, ...Object.fromEntries(WIRED.map((w) => [w.VAR, w.VAR === V ? '' : w.SAMPLE])) });
  if (!sources(connectSrc(hosted)).includes(SAMPLE)) {
    problems.push(`rendered with ${V}=${SAMPLE}, connect-src does not contain it: "${connectSrc(hosted)}"`);
  }
  const metaFilter = new RegExp(`sub_filter\\s+'name="${META}"[^\\n]*`).exec(hosted)?.[0] ?? '';
  if (!metaFilter.includes(SAMPLE)) problems.push(`rendered with ${V}=${SAMPLE}, the meta sub_filter does not write it in.`);
  const expectedEmpty = sources(connectSrc(hosted)).filter((x) => x !== SAMPLE).join(' ');
  if (sources(connectSrc(without)).join(' ') !== expectedEmpty) {
    problems.push(`rendered with ${V} empty, connect-src is "${connectSrc(without)}", not "${expectedEmpty}"`);
  }
  const leftover = [...new Set((hosted.match(/\$\{[A-Z_]+\}/g) ?? []))].filter((v) => ALLOWED.includes(v.slice(2, -1)));
  if (leftover.length) problems.push(`the hosted render leaves ${leftover.join(', ')} unsubstituted; nginx would serve that literal.`);

  // 7. And the container REFUSES what the page will ignore: the page's regex is EXTRACTED and both
  // are run against the same probes, so a change to either side that makes them disagree fails
  // here rather than as a dead socket for every visitor with the container reporting "ok".
  const shapePath = shape.paths.find((p) => existsSync(p));
  const literal = shapePath ? new RegExp(`${shape.name}:\\s*RegExp\\s*=\\s*\\/(.+?)\\/;`).exec(readFileSync(shapePath, 'utf8')) : null;
  if (!literal) {
    problems.push(`${shape.name} not found in ${shape.paths.join(' or ')} — the page/container comparison verified nothing.`);
    continue;
  }
  const pageShape = new RegExp(literal[1]);
  for (const probe of probes) {
    const pageAccepts = pageShape.test(probe);
    const containerAccepts = spawnSync('sh', [files.validator], {
      env: { ...process.env, ...BASE_ENV, LOOPBACK_AGENT_ORIGIN: WIRED[0].SAMPLE, [V]: probe },
      encoding: 'utf8',
    }).status === 0;
    if (pageAccepts !== containerAccepts) {
      problems.push(`${V}="${probe}": ${files.validator} ${containerAccepts ? 'accepts' : 'rejects'} it but the page ${pageAccepts ? 'accepts' : 'IGNORES'} it.`);
    }
  }
}

// 6. The hosted deployment actually PASSES the agent origin in, and the deploy refuses to ship a
// hosted UI without one (the compose file cannot require it: `${VAR:?}` breaks
// `docker compose config --services`, which deploy.sh reads). The bridge may be empty, so only
// passed through.
const COMPOSE = 'docker-compose.production.yml';
if (!existsSync(COMPOSE)) {
  problems.push(`${COMPOSE} does not exist — the hosted deployment could not be checked.`);
} else {
  const compose = readFileSync(COMPOSE, 'utf8');
  const ui = compose.slice(compose.indexOf('\n  ui:'));
  const uiBlock = ui.slice(0, ui.indexOf('\n  cloudflared:') + 1 || undefined);
  if (!/\n  ui:/.test(compose)) {
    problems.push(`${COMPOSE}: no \`ui:\` service — this check has lost its subject.`);
  } else {
    for (const { VAR: V } of WIRED) {
      if (!new RegExp(`\\b${V}\\b`).test(uiBlock)) problems.push(`${COMPOSE}: the \`ui\` service never mentions ${V}, so a deploy from this file never sets it.`);
    }
  }
}
if (!existsSync('deploy.sh')) {
  problems.push('deploy.sh does not exist — the deploy-time requirement could not be checked.');
} else if (!new RegExp(`\\b${VAR}\\b`).test(readFileSync('deploy.sh', 'utf8'))) {
  problems.push(`deploy.sh never mentions ${VAR}, so nothing stops a hosted deploy going out with an empty one.`);
}

if (problems.length) {
  console.error('The loopback agent origin is not wired end to end:\n');
  for (const p of problems) console.error('  - ' + p);
  console.error(
    '\nEither wire it in every file above, or stop claiming it: an operator who sets\n' +
    `${VAR} and gets a page that ignores it has no way to tell.`);
  process.exit(1);
}
console.log(
  `The loopback agent origin is wired: meta, sub_filter, connect-src, envsubst filter and `
  + `validation all name ${VAR}; the template renders it into both the policy and the page; `
  + `and the container and the page agree on which origins are acceptable.`,
);
