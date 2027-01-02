/**
 * Notepad on a desktop, whole: the shipped Desktop over the shipped file list, desktop store and app
 * runtime, with the committed Notepad (apps/first-party/notepad) in its real worker, under its
 * committed manifest's exact bytes. Not part of the app: serve.mjs builds it on its own.
 *
 * Stood in, as app-page-harness does and for its reasons: the server's answers (apps-server.ts), the
 * ML-DSA-65 check (a SHA-256 over the same fields), and the server's file bytes (server-storage.ts,
 * kept in this browser). `?look=` and `?theme=` dress it; `?forget` empties this browser's storage and starts nothing.
 *
 * `window.__desk` is what check-notepad.mjs reads and drives.
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '@/styles/brand-tokens.css';
import '@/index.css';
import { paintHarnessLook } from '../harness-look';
import type { AppInstall, AppListing } from 'citadel-workspace-client-ts';
import wasmUrl from '../../../../apps/first-party/notepad/wasm/notepad.wasm?url';
import manifestText from '../../../../apps/first-party/notepad/manifest.json?raw';
import { Desktop } from '@/components/desktop/Desktop';
import { PAGE_DESK_PORTS } from '@/components/desktop/desk-ports-page';
import type { DeskPorts } from '@/components/desktop/desk-ports';
import { AppZoneContext, zoneClaims, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import type { NodeTabsModel } from '@/components/office/tabs/use-node-tabs';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { PromptDialogProvider } from '@/components/shared/prompt-dialog';
import { InstanceSlots } from '@/lib/citadel-apps/host/instance-slots';
import { STANDARD_HOST_POLICY } from '@/lib/citadel-apps/host/limits';
import { listedApps } from '@/lib/citadel-apps/listing-model';
import { pageAppMeters } from '@/lib/citadel-apps/runtime/page-app-meters';
import { pageInputHold } from '@/lib/citadel-apps/runtime/input-hold';
import { OpenedFiles } from '@/lib/citadel-apps/runtime/opened-files';
import { pageArtifactVerifier, type AppSignatureCheck } from '@/lib/citadel-apps/runtime/verifier';
import { animationFrames } from '@/lib/citadel-apps/runtime/zone-input';
import { createAppZoneRuntime } from '@/lib/citadel-apps/runtime/zone-runtime';
import { pageZoneWatchers } from '@/lib/citadel-apps/runtime/zone-watchers';
import { pageTextDrafts } from '@/lib/citadel-apps/text/page-text-drafts';
import { pageAppNotices } from '@/lib/citadel-apps/app-notices';
import { deviceDeskStore } from '@/lib/desktop/desk-device';
import { eventEmitter } from '@/lib/event-emitter';
import { instanceManager } from '@/lib/multi-instance';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { revfsService } from '@/lib/revfs';
import type { RevfsNode } from '@/types/revfs-types';
import { harnessServer, type HarnessServer } from '../app-page-harness/apps-server';
import { forgetEverything, serverStorage, type ServerStorage } from './server-storage';
import { spawnAppWorker } from '@/lib/citadel-apps/host/spawn-app-worker';

const params: URLSearchParams = new URLSearchParams(window.location.search);
document.documentElement.classList.toggle('dark', params.get('theme') === 'dark');
paintHarnessLook();
const ME: string = 'maya';
const ACCOUNT: bigint = 7n;
const SPACE: string = 'room';
const HOME: string = '/Desktop/Operations - Incident desk';
const TREE: Record<string, { id: string; name: string; kind: string; parent: string | null; children: string[] }> = {
  hw: { id: 'hw', name: 'Halden Works', kind: 'Workspace', parent: null, children: ['ops'] },
  ops: { id: 'ops', name: 'Operations', kind: 'Office', parent: 'hw', children: [SPACE] },
  [SPACE]: { id: SPACE, name: 'Incident desk', kind: 'Room', parent: 'ops', children: [] },
};
const FIRST: Readonly<Record<string, string>> = {
  'Standup.txt': 'Monday\n- Press line back up at 06:40\n- Ordered two spare rollers\n- Ask Ines about the night shift\n\nTuesday\n- Walk the line with Tomas\n',
  'Shopping.txt': 'Rollers\nGrease\nTwo filters, 40 cm\n', 'Read me.md': '# Incident desk\n\nWho is on call is in the calendar.\n',
};

const hex = (b: ArrayBuffer): string => Array.from(new Uint8Array(b), (x: number) => x.toString(16).padStart(2, '0')).join('');
const sha = async (b: Uint8Array): Promise<string> => hex(await crypto.subtle.digest('SHA-256', new Uint8Array(b)));

async function put(name: string, text: string): Promise<void> {
  const bytes: Uint8Array = new TextEncoder().encode(text);
  await revfsService.uploadFileToServer(ACCOUNT, HOME, name, { fileId: crypto.randomUUID(), fileName: name, fileSize: bytes.byteLength, fileType: '', virtualDirectory: HOME, uploadedByCid: ACCOUNT }, bytes);
}
async function seed(): Promise<void> {
  const tree: Awaited<ReturnType<typeof revfsService.getServerTree>> = await revfsService.getServerTree(ACCOUNT);
  if ((tree.children ?? []).some((n): boolean => n.name === 'Desktop')) return;
  await revfsService.serverMkdir(ACCOUNT, '/Desktop');
  await revfsService.serverMkdir(ACCOUNT, HOME);
  await revfsService.serverMkdir(ACCOUNT, `${HOME}/Plans`);
  for (const [name, text] of Object.entries(FIRST)) await put(name, text);
}

async function homeFiles(): Promise<ReadonlyMap<string, RevfsNode>> {
  const walk = (n: RevfsNode, at: string): [string, RevfsNode][] => (n.children ?? []).flatMap((c: RevfsNode): [string, RevfsNode][] => (c.fileMetadata === undefined ? walk(c, `${at}${c.name}/`) : [[`${at}${c.name}`, c]]));
  const root: RevfsNode = await revfsService.getServerTree(ACCOUNT);
  const home: RevfsNode | undefined = (root.children ?? []).find((n): boolean => n.name === 'Desktop')?.children?.[0];
  return new Map(home === undefined ? [] : walk(home, ''));
}

interface DeskProbe { readonly server: ServerStorage; /** Every file, by its path in the space's own folder. */ readonly names: () => Promise<readonly string[]>; readonly text: (name: string) => Promise<string | null>; readonly put: typeof put; readonly complaints: string[] }

async function start(): Promise<void> {
  const wasm: Uint8Array = new Uint8Array(await (await fetch(wasmUrl)).arrayBuffer());
  const manifestBytes: Uint8Array = new TextEncoder().encode(manifestText);
  const manifest: { id: string; version: string; publisher: { mldsa65_public_key: string }; capabilities: { cap: AppInstall['granted'][number] }[] } = JSON.parse(manifestText) as never;
  const key: string = manifest.publisher.mldsa65_public_key;
  const [mHash, wHash] = [await sha(manifestBytes), await sha(wasm)];
  const standIn = (m: string, w: string): Promise<string> => sha(new TextEncoder().encode(`${key}|${manifest.id}|${manifest.version}|${m}|${w}`));
  const check: AppSignatureCheck = async (i) => hex(i.signature.slice().buffer) === await standIn(i.manifestSha256Hex, i.wasmSha256Hex);
  const signature: string = await standIn(mHash, wHash);
  const apps: HarnessServer = harnessServer({ installId: 'np', manifestBytes, signatureHex: signature, wasm });
  const listing: AppListing = { source: { Global: { catalogue_version: 1n } }, manifest_bytes: manifestBytes, signature };
  const install: AppInstall = {
    id: 'np', app_id: manifest.id, version: manifest.version, manifest_sha256: mHash, artifact_sha256: wHash, pinned_publisher_key: key,
    scope: 'Workspace', granted: manifest.capabilities.map((c) => c.cap),
    details: { host_network_hosts: [], server_network_hosts: [], ihttp_routes: [], ihttp_call_targets: [], ihttp_p2p_routes: [], topics: [] },
    installed_by: ME, installed_at_ms: 1n, state: 'Active', previous: null, injected_header_into: [], source: { Global: { catalogue_version: 1n } },
  };
  instanceManager.setCid(ACCOUNT);
  const server: ServerStorage = await serverStorage(ACCOUNT);
  await seed();
  await deviceDeskStore.styleOf(ACCOUNT).save({ id: params.get('look') ?? 'classic', plain: false });
  const complaints: string[] = [];
  const report = (what: string, detail: unknown): void => { complaints.push(what); console.error(what, detail); };
  const verifier = pageArtifactVerifier(crypto.subtle, check);
  const runtime = createAppZoneRuntime({
    transport: apps.transport, verifier, policy: STANDARD_HOST_POLICY, slots: new InstanceSlots(12),
    clock: { now: () => performance.now(), after: (ms: number, fire: () => void) => { const id: number = window.setTimeout(fire, ms); return () => window.clearTimeout(id); } },
    spawn: spawnAppWorker, frames: animationFrames, watch: pageZoneWatchers, newInstanceId: () => crypto.randomUUID(),
    audit: (): void => undefined, report, offscreen: (c: HTMLCanvasElement) => c.transferControlToOffscreen(),
    portWorld: async () => ({
      transport: apps.transport, // It is granted nothing the agent answers, so asking it at all is a fault.
      agent: { send: async (): Promise<void> => { throw new Error('Notepad asked the agent'); }, listen: () => () => undefined, newRequestId: () => crypto.randomUUID() }, agentSession: null, log: { LogWrite: ({ message }) => { console.info(`[app] ${message}`); return { ok: null }; } },
      pushes: () => () => undefined, sha256Hex: verifier.sha256Hex, nowMs: () => Date.now(), every: () => () => undefined,
      peerCid: () => null, presence: () => null, peerForMe: () => null, topicRecord: { group: () => undefined, request: () => undefined },
      groupHolds: { held: () => undefined, released: () => undefined }, report, notices: pageAppNotices, ownWrites: null,
    }),
    pageUrl: () => window.location.href, locale: () => 'en', dpr: () => window.devicePixelRatio, theme: () => ({}),
    opened: new OpenedFiles(), inputHold: pageInputHold, meters: pageAppMeters, textDrafts: pageTextDrafts,
  });
  const env: AppZoneEnvironment = {
    nodeId: SPACE, me: ME, ancestors: ['ops', 'hw'], mayInstall: 'yes', managesApps: 'no', runtime,
    data: { listing: async () => ({ ok: true, value: listedApps([listing])[0] }), installs: async () => ({ ok: true, value: [install] }), setDisabledForMe: async (_i: string, d: boolean) => ({ ok: true, value: d }),
      surfaceChoices: async () => ({ ok: true, value: new Map() }), setPeerConsentForMe: async (_i, c) => ({ ok: true, value: { ...c, at_ms: 1n } }), uninstall: async () => ({ ok: false, refusal: 'Unavailable' }),
      install: async () => { throw new Error('the harness installs nothing'); } },
    reload: (): void => undefined, openLink: () => undefined, linkUrl: () => '', copyText: async () => undefined, ...zoneClaims(),
  };
  const here: InstallsHere = { kind: 'known', installs: [install], me: ME, nodeId: SPACE, ancestors: ['ops', 'hw'], chosen: new Map() };
  const ports: DeskPorts = { ...PAGE_DESK_PORTS, useMap: () => ({ node: (id: string) => TREE[id] ?? null, goTo: (): void => undefined }) };
  const model = { list: { tabs: [] }, canConfigure: false, desktop: { open: true, show: (): void => undefined, close: (): void => undefined }, change: async (): Promise<boolean> => false } as unknown as NodeTabsModel;
  const textOf = async (path: string): Promise<string | null> => {
    const node: RevfsNode | undefined = (await homeFiles()).get(path);
    const bytes: Uint8Array | null = node?.fileMetadata === undefined ? null : await server.bytes(node.fileMetadata.virtualDirectory);
    return bytes === null ? null : new TextDecoder().decode(bytes);
  };
  const probe: DeskProbe = {
    server, put, complaints,
    names: async (): Promise<readonly string[]> => [...(await homeFiles()).keys()], text: textOf,
  };
  (window as unknown as { __desk: DeskProbe }).__desk = probe;
  // The server says what it stores as often as it is asked; here it says so unasked.
  setInterval((): void => eventEmitter.emit('server:capabilities:loaded', { allowServerFileTransfer: true, allowServerRevfsStorage: true, maxFileTransferSizeMb: 100, revfsStorageQuotaMb: 1000, revfsStorageRefusal: null }), 100);
  const Page = (): JSX.Element => {
    const [reaching] = useState<readonly AppInstall[]>([install]);
    return <div style={{ height: '100dvh' }}><Desktop nodeId={SPACE} account={ACCOUNT} here={here} reaching={reaching} model={model} ports={ports} /></div>;
  };
  createRoot(document.getElementById('root') as HTMLElement).render(
    <MemoryRouter initialEntries={['/workspace?nodeId=room']}><ConfirmDialogProvider><PromptDialogProvider><AppZoneContext.Provider value={env}><Page /></AppZoneContext.Provider></PromptDialogProvider></ConfirmDialogProvider></MemoryRouter>,
  );
}
if (params.has('forget')) void forgetEverything().then((): void => { document.title = 'forgotten'; });
else void start();
