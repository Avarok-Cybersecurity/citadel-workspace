/**
 * Every relay lookup leaves its answer where the Network path dialog can read it: relays given,
 * none configured, refused, or could not be fetched and why. Found live: a call showed only its
 * direct path and nothing said why no relay was there.
 *
 * Only the transport is faked (the port answers as the workspace would, or throws as the real
 * port throws); the cache, the parsing and the classification are the production code.
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { IceServersCache, type IceServersPort } from '../cache';
import { causeOf, RelayLookupLost, RelayLookupTimeout, type RelayLookup, type RelayLookupCause } from '../relay-lookups';
import { workspaceIceServersPort } from '../workspace-port';
import { eventEmitter } from '@/lib/event-emitter';

const CID: bigint = 7n;
const NOW_MS: number = 1_700_000_000_000;

afterEach(() => { vi.restoreAllMocks(); });

async function lookupWith(answer: () => Promise<unknown>): Promise<RelayLookup[]> {
  vi.spyOn(console, 'warn').mockImplementation((): void => {});
  const seen: RelayLookup[] = [];
  const port: IceServersPort = { request: answer };
  await new IceServersCache(port, (): number => NOW_MS, (cid: bigint, l: RelayLookup): void => { if (cid === CID) seen.push(l); }).get(CID);
  return seen;
}

describe('each relay lookup records its answer', () => {
  it('relays given, with how many', async () => {
    const grant: unknown = { IceServers: { ice_servers: [{ urls: ['turn:a'], username: 'u', credential: 'c' }, { urls: ['turn:b'], username: 'u', credential: 'c' }], expires_at: NOW_MS / 1000 + 600 } };
    expect(await lookupWith(async (): Promise<unknown> => grant)).toEqual([{ kind: 'given', count: 2, atMs: NOW_MS }]);
  });

  it('none configured, with the workspace\'s reason', async () => {
    expect(await lookupWith(async (): Promise<unknown> => ({ IceServersUnavailable: { reason: 'no relay configured' } })))
      .toEqual([{ kind: 'not_configured', reason: 'no relay configured', atMs: NOW_MS }]);
  });

  it('refused, with the workspace\'s message', async () => {
    expect(await lookupWith(async (): Promise<unknown> => ({ Error: 'not a member' })))
      .toEqual([{ kind: 'refused', reason: 'not a member', atMs: NOW_MS }]);
  });

  it('timed out, as a timeout', async () => {
    const seen: RelayLookup[] = await lookupWith(async (): Promise<unknown> => { throw new RelayLookupTimeout('GetIceServers: no answer within 5000ms'); });
    expect(seen).toEqual([{ kind: 'unreachable', cause: 'timed_out', reason: 'request failed: GetIceServers: no answer within 5000ms', atMs: NOW_MS }]);
  });

  it('the agent connection lost, as lost', async () => {
    const seen: RelayLookup[] = await lookupWith(async (): Promise<unknown> => { throw new RelayLookupLost('lost'); });
    expect(seen.map((l: RelayLookup): string => (l.kind === 'unreachable' ? l.cause : l.kind))).toEqual(['connection_lost']);
  });

  it('an answer it cannot read, as an error', async () => {
    const seen: RelayLookup[] = await lookupWith(async (): Promise<unknown> => ({ Nonsense: true }));
    expect(seen.map((l: RelayLookup): string => (l.kind === 'unreachable' ? `${l.cause}: ${l.reason}` : l.kind))).toEqual(['error: unrecognised answer']);
  });
});

describe('the workspace port says how it failed', () => {
  const failureOf = async (after: () => void): Promise<RelayLookupCause> => {
    const asked: Promise<unknown> = workspaceIceServersPort({ send: async (): Promise<void> => {}, timeoutMs: 20 }).request(CID);
    after();
    return asked.then((): RelayLookupCause => { throw new Error('answered'); }, causeOf);
  };

  it('no answer in time is a timeout', async () => {
    expect(await failureOf((): void => {})).toBe('timed_out');
  });

  it('the agent socket closing is a lost connection', async () => {
    expect(await failureOf((): void => { eventEmitter.emit('websocket-disconnected', undefined); })).toBe('connection_lost');
  });
});
