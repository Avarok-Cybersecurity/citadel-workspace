// One end of a call: a browser on one of the lab's machines, showing the E2E page, with the agent
// in the page or installed beside it (the example the handover E2E runs, with the shipped agent's
// kernel and supervisor).
import { chmodSync, createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DIRECT_PATH, TENANT_HOST_SUFFIX, account, openE2ePage, playwrightFrom, step } from '../drive.mjs';
import { HERE, net, plan, sleep } from './plan.mjs';

/** Loopback ports, each inside its own machine's namespace; never 12345. */
const PAGE_PORT = 28761;
const AGENT_PORT = 26671;
const ORIGIN = `http://127.0.0.1:${PAGE_PORT}`;
/** Test bounds (PCND): generous for two browsers and two agents starting on one runner. */
const READY_MS = 60_000;
const STEP_MS = 90_000;

const STUN = [plan.STUN_1, plan.STUN_2, plan.STUN_3].map((ip) => `${ip}:${plan.STUN_PORT}`);
const IN_PAGE_AGENT = { stun_servers: STUN, backend: { kind: 'in_memory' }, server_certificate: 'self_signed_accepted',
    store_lock_wait_ms: 1000, role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc: 'page_host', direct_path: DIRECT_PATH, tenant_host_suffix: TENANT_HOST_SUFFIX };

/** `command` on machine `ns`, its output in `log`, each line with the time it was said; resolves with it once it has printed `ready`. */
export async function startUntil(ready, log, ns, command, args) {
    const child = net.start(ns, command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RUST_LOG: 'info,sctp_proto=debug,is=debug' } });
    const file = createWriteStream(log);
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${command} did not say "${ready}" within ${READY_MS} ms (${log})`)), READY_MS);
        const keep = (line) => file.write(`${new Date().toISOString()} ${line}\n`);
        createInterface({ input: child.stderr }).on('line', keep);
        createInterface({ input: child.stdout }).on('line', (line) => {
            keep(line);
            if (!line.includes(ready)) return;
            clearTimeout(timer);
            resolve();
        });
        child.on('exit', (code) => reject(new Error(`${command} exited: ${code} (${log})`)));
    });
    return child;
}

/** Runs in the page before its own code: says in the console where each peer connection's ICE is, and over which pair. */
function sayWhereIceIs() {
    const Real = window.RTCPeerConnection;
    let opened = 0;
    window.RTCPeerConnection = class extends Real {
        constructor(...args) {
            super(...args);
            const id = opened += 1;
            const say = (what) => console.log(`[ice ${id}] ${what}`);
            this.addEventListener('iceconnectionstatechange', () => say(`connection ${this.iceConnectionState}`));
            this.addEventListener('icegatheringstatechange', () => say(`gathering ${this.iceGatheringState}`));
            this.addEventListener('icecandidate', ({ candidate }) => say(`candidate ${candidate?.candidate ?? 'none left'}`));
            this.addEventListener('connectionstatechange', () => {
                const ice = this.sctp?.transport?.iceTransport;
                if (!ice || ice.saysItsPair) return;
                ice.saysItsPair = true;
                ice.addEventListener('selectedcandidatepairchange', () => {
                    const pair = ice.getSelectedCandidatePair();
                    say(`pair ${pair?.local?.candidate} to ${pair?.remote?.candidate}`);
                });
            });
        }
    };
}

/** A launcher that puts Chromium on machine `ns`: Playwright starts it like any other browser. */
function browserOn(ns, dir) {
    const path = join(dir, 'chromium');
    const chromium = playwrightFrom(process.env.PLAYWRIGHT_FROM).chromium;
    writeFileSync(path, `#!/bin/sh\nexec ip netns exec ${ns} '${chromium.executablePath()}' "$@"\n`);
    chmodSync(path, 0o755);
    return chromium.launch({ executablePath: path, headless: true });
}

/**
 * Starts an end and signs a new account in. `build` holds what it runs: `root` (assemble.sh's page)
 * and `bin` (the examples), so the two ends of a call can be of different versions.
 */
export async function startEnd({ name, kind, ns, build, out }) {
    const dir = join(out, name);
    mkdirSync(dir, { recursive: true });
    const children = [await startUntil('serving', join(dir, 'page-server.log'), ns, process.execPath, [join(HERE, '../serve.mjs'), build.root, PAGE_PORT])];
    if (kind === 'installed') {
        children.push(await startUntil('e2e agent on', join(dir, 'agent.log'), ns, join(build.bin, 'e2e_agent'), [`127.0.0.1:${AGENT_PORT}`, ORIGIN, join(dir, 'data')]));
    }
    const browser = await browserOn(ns, dir);
    const page = await (await browser.newContext()).newPage();
    const consoleLog = createWriteStream(join(dir, 'console.log'));
    page.on('console', (m) => consoleLog.write(`${new Date().toISOString()} ${m.text()}\n`));
    page.on('worker', (w) => w.on('console', (m) => consoleLog.write(`${new Date().toISOString()} worker ${m.text()}\n`)));
    await page.addInitScript(sayWhereIceIs);
    await openE2ePage(page, ORIGIN, name);
    if (kind === 'installed') {
        await page.evaluate(([url, agent, ms]) => window.e2e.bindInstalled(url, agent, ms), [`ws://127.0.0.1:${AGENT_PORT}`, IN_PAGE_AGENT, READY_MS]);
    } else {
        await page.evaluate(([agent, ms]) => window.e2e.start(agent, ms), [IN_PAGE_AGENT, READY_MS]);
    }
    step(name, `agent ready (${kind})`);
    await page.addScriptTag({ type: 'module', url: './call-page.js' });
    await page.waitForFunction(() => window.call !== undefined, null, { timeout: READY_MS });
    const server = `${kind === 'installed' ? plan.SERVER_TCP : plan.SERVER_WS}:${plan.SERVER_PORT}`;
    const cid = await account(page, server, `person ${name}`, `${name}${Date.now()}`, null, STEP_MS);
    return {
        name, page, cid,
        async stop() {
            await browser.close();
            for (const child of children) child.removeAllListeners('exit').kill('SIGTERM');
            await sleep(500);
        },
    };
}
