/**
 * About, over an agent stood in for at the wire: the capability answer, the sender and the answers
 * are where the app has them, and the page, its ports and its polling are the shipped ones.
 * `?agent=` is who answers: `installed` (the default), `first` (its readings carry no CPU use
 * yet), `older` (it does not say it reads the computer), `in-page` (the page's own agent).
 */
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { About } from '@/components/about/About';
import { registerCapabilityRoute } from '@/lib/agent-conversations/capabilities';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';

const GB = 1024n ** 3n;
const OFFERS = { supervisesP2p: true, stagesUploads: true, nativePicker: true, takesConsole: false, servesApps: true, notesToSelf: true, linkPreviews: true, noticesHeard: false, appNotices: false, handsBackRedirects: false, opensPublicWeb: false };
/** A busy minute, the same one each time: what a screenshot shows does not change from run to run. */
const wave = (/** @type {number} */ at, /** @type {number} */ core) => 34 + 26 * Math.sin((at + core * 3) / 4) + (core % 5) * 3;
let asked = 0;

/** What an agent has not got yet crosses the wire as `undefined`, whatever its type says. */
const NOT_YET = /** @type {null} */ (/** @type {unknown} */ (undefined));

/** @param {boolean} measured @returns {import('citadel-internal-service-wasm-client').MachineFigures} */
const figures = (measured) => ({
  cpu: measured ? { percent: wave(asked, 0), per_core: Array.from({ length: 16 }, (_, core) => wave(asked, core)) } : NOT_YET,
  cores: 16, memory_used_bytes: 35n * GB + BigInt(asked) * 10_000_000n, memory_total_bytes: 64n * GB, system: 'macOS', system_version: '27.4', architecture: 'aarch64',
});

/** How many KB a second the Task Manager's apps send and receive, by installed app; the rest move nothing. */
const MOVES = new Map([['i2', [412, 133]], ['i0', [66, 21]], ['i4', [14, 62]], ['i1', [1, 2]]]);
/** Counted from when the page was opened, as an agent counts from when it started. @param {{ cid: bigint, install_id: string }} asked @param {string | undefined} requestId */
const moved = ({ cid, install_id }, requestId) => {
  const [out, back] = MOVES.get(install_id) ?? [0, 0];
  const since = (/** @type {number} */ kb) => BigInt(Math.round((kb * 1024 * (performance.now() + 600_000)) / 1000));
  return { cid, request_id: requestId, install_id, bytes_out: since(out), bytes_in: since(back), requests: 1n, refused: 0n };
};

/** Puts the agent the address asks for in place, once, before the page under it is drawn. @param {{ children: import('react').ReactNode }} props */
export function WithAgent({ children }) {
  useState(() => standIn(new URLSearchParams(window.location.search).get('agent') ?? 'installed'));
  return children;
}

/** @param {string} agent */
function standIn(agent) {
  agentMode.set(agent === 'in-page' ? 'worker' : 'loopback');
  registerCapabilityRoute({ isLeader: () => false, askLeader: async () => ({ ...OFFERS, servesApps: agent !== 'older', readsMachine: agent !== 'older' && agent !== 'in-page' }) });
  registerConversationSender(async (request, requestId) => {
    if ('GetAppNetUsage' in request) { queueMicrotask(() => eventEmitter.emit('websocket-message', { AppNetUsage: moved(/** @type {{ cid: bigint, install_id: string }} */ (request.GetAppNetUsage), requestId) })); return; }
    if (!('MachineStats' in request)) return;
    asked += 1;
    document.documentElement.dataset.asked = String(asked);
    queueMicrotask(() => eventEmitter.emit('websocket-message', { MachineStatsResponse: { cid: 0n, request_id: requestId, agent: { version: '0.15.45', uptime_s: 11_100n, memory_bytes: 96_000_000n, cpu_percent: 0.4 }, machine: figures(agent !== 'first') } }));
  });
}

export const ABOUT_SCENARIOS = {
  about: () => <WithAgent><MemoryRouter><div className="mx-auto max-w-[520px] bg-background p-[16px] text-foreground"><About /></div></MemoryRouter></WithAgent>,
};
