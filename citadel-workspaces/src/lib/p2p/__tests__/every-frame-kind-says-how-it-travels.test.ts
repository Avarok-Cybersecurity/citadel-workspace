/**
 * Every kind of P2P frame says how it travels, and travels that way.
 *
 * Automatic frames (typing, presence, receipts, the readiness probe, call keep-alives) once rode
 * the reliable queue because it was the only road and nothing asked. They filled the 1024 frames a
 * contact device's queue holds and the person's own messages were refused (retro
 * docs/retros/2026-12-14-release-442.md, error 1). Three things are pinned here:
 *
 *  - the tables in delivery-class.ts cover every kind (the compiler does that) and are what the
 *    agent's tests read: the manifest beside the agent's fixtures is exactly `deliveryManifest()`;
 *  - each road refuses a frame of the other class before a byte is sent, and a kind no table knows
 *    has no road at all;
 *  - nothing reaches the reliable send around the roads that ask.
 *
 * Real: the tables, the guard, the send operations, the file-transfer signal sender. Stood in: the
 * websocket service (the agent socket beneath it) and the auto-connect service (it dials peers).
 *
 * To rewrite the manifest after a deliberate change: WRITE_DELIVERY_MANIFEST=1 npx vitest run
 * src/lib/p2p/__tests__/every-frame-kind-says-how-it-travels.test.ts, then run the agent's
 * `the_page_and_the_agent_class_every_frame_alike` (kernel/ilm/automatic_manifest_tests.rs).
 *
 * Controls: class Typing reliable → the manifest case fails here and the agent's test fails there;
 * drop `mustTravel` from sendP2PCommand → "the reliable road refuses" fails; drop it from
 * sendPlainCommand → "the plain road refuses" fails; send a layer through sendAtChatLevel from a
 * new file → the last case fails.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { P2PCommandType, type P2PCommand } from '@/types/p2p-commands';

const sent: string[] = [];
vi.mock('../../websocket-service', () => ({
  websocketService: {
    sendP2PMessageBytes: async (): Promise<void> => { sent.push('plain'); },
    sendP2PMessageReliable: async (): Promise<void> => { sent.push('reliable'); },
  },
}));
vi.mock('../../p2p-auto-connect-service', () => ({
  p2pAutoConnectService: { ensurePeerConnectedInBackground: async (): Promise<void> => {} },
}));

const { sendP2PCommand, sendPlainCommand, trySendPlainCommand } = await import('../message-send-operations');
const { CLASS_BY_ACK, CLASS_BY_CALL_SIGNAL, CLASS_BY_COMMAND, CLASS_BY_LAYER, deliveryClassOf, deliveryManifest, mustTravel } = await import('../delivery-class');
type DeliveryClass = ReturnType<typeof deliveryClassOf> & string;

const MANIFEST: string = join(process.cwd(), '..', 'citadel-internal-service', 'citadel-internal-service', 'tests', 'fixtures', 'p2p_commands', 'delivery-classes.json');
const SRC: string = join(process.cwd(), 'src');
type SenderConfig = Parameters<typeof sendP2PCommand>[0];
const config: SenderConfig = { getCurrentCid: async (): Promise<bigint> => 1n } as unknown as SenderConfig;

const as = (type: P2PCommandType, payload: object): P2PCommand => ({ type, payload } as unknown as P2PCommand);
/** One command of every kind the tables name, with the class its table gives it. */
const EVERY_KIND: Array<[string, P2PCommand, DeliveryClass]> = [
  ...Object.entries(CLASS_BY_LAYER).map(([kind, cls]: [string, DeliveryClass]): [string, P2PCommand, DeliveryClass] =>
    [`layer ${kind}`, as(P2PCommandType.MessagingLayerCommand, { layer: { type: kind }, sender_cid: 1n, recipient_cid: 2n }), cls]),
  ...Object.entries(CLASS_BY_CALL_SIGNAL).map(([kind, cls]: [string, DeliveryClass]): [string, P2PCommand, DeliveryClass] =>
    [`call ${kind}`, as(P2PCommandType.CallSignal, { kind, call_id: 'c' }), cls]),
  ...Object.entries(CLASS_BY_ACK).map(([kind, cls]: [string, DeliveryClass]): [string, P2PCommand, DeliveryClass] =>
    [`ack ${kind}`, as(P2PCommandType.MessageAck, { ack_type: kind, message_id: 'm', timestamp: 1 }), cls]),
  ...Object.entries(CLASS_BY_COMMAND).map(([kind, cls]: [string, DeliveryClass]): [string, P2PCommand, DeliveryClass] =>
    [`command ${kind}`, as(kind as P2PCommandType, {}), cls]),
];
const of = (cls: DeliveryClass): Array<[string, P2PCommand, DeliveryClass]> => EVERY_KIND.filter(([, , c]: [string, P2PCommand, DeliveryClass]): boolean => c === cls);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string): string[] => {
    const path: string = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

beforeEach((): void => { sent.length = 0; });

describe('every kind of P2P frame', () => {
  it('is in the manifest the agent reads, with the class its table gives it', () => {
    const current: string = `${JSON.stringify(deliveryManifest(), null, 2)}\n`;
    if (process.env.WRITE_DELIVERY_MANIFEST === '1') writeFileSync(MANIFEST, current);
    expect(readFileSync(MANIFEST, 'utf8'), 'delivery-classes.json is not what delivery-class.ts says; see this file\'s header').toBe(current);
  });

  it('has both classes in use, so neither road\'s refusal is vacuous', () => {
    expect(of('plain').length).toBeGreaterThan(5);
    expect(of('reliable').length).toBeGreaterThan(5);
    for (const [name, command, cls] of EVERY_KIND) expect(deliveryClassOf(command), name).toBe(cls);
  });

  it.each(of('plain'))('%s is worth nothing late: the reliable road refuses it and sends nothing', async (_name: string, command: P2PCommand) => {
    await expect(sendP2PCommand(config, 2n, command, 1n)).rejects.toThrow(/travels plain/);
    expect(sent).toEqual([]);
    await sendPlainCommand(config, 2n, command, 1n);
    expect(sent).toEqual(['plain']);
  });

  it.each(of('reliable'))('%s must arrive: the plain road refuses it and sends nothing', async (_name: string, command: P2PCommand) => {
    await expect(sendPlainCommand(config, 2n, command, 1n)).rejects.toThrow(/travels reliable/);
    await expect(trySendPlainCommand(config, 2n, command)).rejects.toThrow(/travels reliable/);
    expect(sent).toEqual([]);
    await sendP2PCommand(config, 2n, command, 1n);
    expect(sent).toEqual(['reliable']);
  });

  it('a kind no table knows has no road', async () => {
    const unknown: P2PCommand[] = [
      as(P2PCommandType.MessagingLayerCommand, { layer: { type: 'Nudge' }, sender_cid: 1n, recipient_cid: 2n }),
      as(P2PCommandType.CallSignal, { kind: 'CallQualityReport', call_id: 'c' }),
      as('Nudge' as P2PCommandType, {}),
    ];
    for (const command of unknown) {
      expect(deliveryClassOf(command)).toBeUndefined();
      expect((): void => mustTravel(command, 'reliable')).toThrow(/no delivery class/);
      await expect(sendPlainCommand(config, 2n, command, 1n)).rejects.toThrow(/no delivery class/);
    }
    expect(sent).toEqual([]);
  });
});

describe('the reliable send', () => {
  /** Files that hand a payload to the queue. Each that builds a command asks its class first. */
  const BUILDS_A_COMMAND: string[] = ['lib/file-transfer/in-band-signals.ts', 'lib/p2p/message-send-operations.ts', 'lib/revfs/revfs-io.ts'];
  /** Wiring and the service itself: they pass on bytes a guarded road already built. */
  const PASSES_BYTES_ON: string[] = ['components/hooks/useConnectionHandler.ts', 'lib/websocket-service/core.ts', 'lib/websocket/messenger-operations.ts'];

  it('is reached only by roads that ask the frame\'s class first', () => {
    const callers: string[] = sources(SRC)
      .filter((f: string): boolean => /sendP2PMessageReliable\(|sendAtChatLevel\(/.test(readFileSync(f, 'utf8')))
      .map((f: string): string => relative(SRC, f)).sort();
    expect(callers).toEqual([...BUILDS_A_COMMAND, ...PASSES_BYTES_ON].sort());
    for (const file of BUILDS_A_COMMAND) expect(readFileSync(join(SRC, file), 'utf8'), file).toMatch(/mustTravel\(command, 'reliable'\)/);
  });
});
