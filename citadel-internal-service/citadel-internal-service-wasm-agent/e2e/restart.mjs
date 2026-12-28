// The installed agent restarts and the browser gives its sessions back, on any system: one page
// signs its accounts in on the agent and copies them, the agent is stopped and started again over
// its own files, and the page gives back what it copied (citadel-internal-service
// docs/AGENT-HANDOVER.md §5). Every session is there again and nothing asks for a password. Once
// with one account and once with two. Before that the agent holds none, so the copy did it.
//
// It starts what it needs itself, with no shell, so that it runs on Windows too.
//
// Usage: PLAYWRIGHT_FROM=... node restart.mjs <page root> <bin dir> <out dir> <engine>
//   page root: assemble.sh's output; bin dir: holds the release e2e_server and e2e_agent examples
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { account, DIRECT_PATH, TENANT_HOST_SUFFIX, openE2ePage, playwrightFrom, step } from './drive.mjs';
import { LEASE_TTL_MS, installedAgent, sessions, signedInAgain, until } from './handover-steps.mjs';

const [root, bin, out, engine] = process.argv.slice(2);
if (!engine) throw new Error('usage: PLAYWRIGHT_FROM=... node restart.mjs <page root> <bin dir> <out dir> <engine>');
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);
const exe = (name) => join(bin, process.platform === 'win32' ? `${name}.exe` : name);
const here = (name) => fileURLToPath(new URL(name, import.meta.url));

// The test's own ports, ci.sh's defaults; none is the installed agent's 12345.
const TCP = '127.0.0.1:26661';
const WS = '127.0.0.1:26662';
const AGENT_PORT = 26671;
const PAGE_PORT = 28761;
const STUN = ['25530', '25531', '25532'];
const ORIGIN = `http://127.0.0.1:${PAGE_PORT}`;
// Test bounds (PCND): generous for a release build on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 90_000;
const RESUME_LIFETIME_S = 3_600;
const LOCK_WAIT_MS = 3_000;

mkdirSync(out, { recursive: true });
const running = [];
function run(name, command, args) {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const log = createWriteStream(join(out, `${name}.log`));
    child.stdout.pipe(log);
    child.stderr.pipe(log);
    child.on('exit', (code) => { if (running.includes(child)) step(name, `exited early: ${code}`); });
    running.push(child);
}
const listens = (port) => new Promise((ok) => {
    const socket = connect(port, '127.0.0.1', () => { socket.destroy(); ok(true); });
    socket.on('error', () => ok(false));
});
const portOf = (address) => Number(address.split(':')[1]);

/** One browser of its own and one agent of its own, with `count` accounts signed in on it. */
async function restarts(count) {
    const dir = join(out, `accounts-${count}`);
    mkdirSync(dir, { recursive: true });
    const installed = installedAgent(exe('e2e_agent'), AGENT_PORT, ORIGIN, join(dir, 'agent'));
    const context = await playwright[engine].launchPersistentContext(join(dir, 'profile'), { headless: true });
    try {
        await installed.start();
        const page = await context.newPage();
        page.on('console', (m) => { if (/fatal|panic|error/i.test(m.text())) console.log(`  console: ${m.text().slice(0, 300)}`); });
        await openE2ePage(page, ORIGIN, 'page');
        const store = await page.evaluate((n) => window.e2e.probe(n), `e2e-restart-${count}-${Date.now()}`);
        const agent = { stun_servers: STUN.map((p) => `127.0.0.1:${p}`), backend: store,
            server_certificate: 'self_signed_accepted', store_lock_wait_ms: LOCK_WAIT_MS,
            role: { kind: 'active', lease_ttl_ms: LEASE_TTL_MS }, webrtc: 'none', direct_path: DIRECT_PATH,
            tenant_host_suffix: TENANT_HOST_SUFFIX };
        await page.evaluate(([u, a, ms]) => window.e2e.bindInstalled(u, a, ms), [installed.url, agent, READY_MS]);

        const people = [];
        for (let i = 0; i < count; i += 1) {
            for (const kind of ['RegisterSuccess', 'ConnectSuccess']) await page.evaluate((k) => window.e2e.forget(k), kind);
            const name = `person${i}`;
            people.push({ name, page, cid: await account(page, TCP, name, `${name}-${count}-${Date.now()}`, RESUME_LIFETIME_S, STEP_MS) });
        }
        await page.evaluate(() => window.e2e.restartStandby());
        const kept = () => page.evaluate((t) => window.e2e.mirror(t).then(() => window.e2e.keptSessions()), LEASE_TTL_MS);
        const all = people.map((p) => String(p.cid)).sort();
        await until(`the browser's copy has the sessions of ${count} account(s)`,
            async () => JSON.stringify((await kept()).sort()) === JSON.stringify(all), STEP_MS);

        installed.stop();
        step('installed agent', 'stopped');
        await until('its port is free', async () => !(await listens(AGENT_PORT)), READY_MS);
        await installed.start();
        await page.evaluate((u) => window.e2e.rebind(u), installed.url);
        const before = (await sessions(page, STEP_MS)).sessions;
        if (before.length !== 0) throw new Error(`the agent had ${before.length} session(s) before any was given back`);

        await page.evaluate((t) => window.e2e.giveSessionsBack(t), LEASE_TTL_MS);
        for (const person of people) await signedInAgain(person, STEP_MS);
        step('PASS', `${count} account(s) back after a restart, with no password`);
    } finally {
        installed.stop();
        await context.close();
    }
}

let failed = false;
try {
    run('server', exe('e2e_server'), [TCP, WS]);
    run('stun', process.execPath, [here('stun.mjs'), ...STUN]);
    run('serve', process.execPath, [here('serve.mjs'), root, String(PAGE_PORT)]);
    await until('the server and the page server listen',
        async () => (await Promise.all([portOf(TCP), portOf(WS), PAGE_PORT].map(listens))).every(Boolean), READY_MS);
    await restarts(1);
    await restarts(2);
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.stack}`);
} finally {
    for (const child of running.splice(0)) child.kill();
}
process.exit(failed ? 1 : 0);
