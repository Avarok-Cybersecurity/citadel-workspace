/**
 * An installed agent whose greeting says nothing of lending or of proofs is asked for its records
 * and given the browser's, and nothing it does not know: no AccountProof, no file keys.
 *
 * TEST FAKE: the ports script the agents' answers; the greeting's reading, the page's proof steps
 * and the library's copying are the shipped ones.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  importAccountRecords, mirrorInstalledAgent, showingAccounts,
  type AccountRecord, type HandoverPort, type InternalServiceRequest, type InternalServiceResponse, type Mirrored, type WriterLease,
} from 'citadel-internal-service-wasm-client';
import { agentFacts, readGreetingFacts } from '../../agent-update/agent-facts';
import { installedPageValues, PAGE_PROOFS } from '../installed-page-values';

const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 4n, expires_at_ms: 40_000n };
const record = (key: AccountRecord['key']): AccountRecord => ({ key, generation: { lease: 4n, seq: 1n }, bytes: new Uint8Array([1]) });
let asked: InternalServiceRequest[] = [];

const agent: HandoverPort = {
  request: async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
    asked.push(r);
    if ('ExportAccountRecords' in r) return { AccountRecordsExported: { cid: 0n, records: { lease: LEASE, records: [] }, request_id: null } };
    if ('ImportAccountRecords' in r) return { AccountRecordsImported: { cid: 0n, lease: LEASE, written: [], request_id: null } };
    throw new Error(`an older agent does not know ${Object.keys(r)[0]}`);
  },
};
const kinds = (): string[] => asked.map((r: InternalServiceRequest): string => Object.keys(r)[0] ?? '');

beforeEach((): void => {
  asked = [];
  agentFacts.set(readGreetingFacts({ agent_version: '0.15.38', types_hash: 'older', takes_page_values: true }));
});

describe('an agent from before file keys and proofs', () => {
  it('is copied from with the one request it knows', async () => {
    const mirrored: Mirrored = await mirrorInstalledAgent(showingAccounts(agent, PAGE_PROOFS)(agent), agent, 30_000n);
    expect(kinds()).toEqual(['ExportAccountRecords', 'ImportAccountRecords']);
    expect(mirrored).toEqual({ lease: LEASE, leftOut: [], notProved: [], holds: null, keptOwn: [], unsentApart: [] });
  });

  it('is given the browser’s records without the kind it cannot read', async () => {
    const records: AccountRecord[] = [record({ Account: { cid: 7n } }), record('FileKeys'), record('PageValues')];
    await importAccountRecords(showingAccounts(agent, PAGE_PROOFS)(agent), { lease: LEASE, records }, { TakeLease: { ttl_ms: 30_000n } }, await installedPageValues());
    expect(kinds()).toEqual(['ImportAccountRecords']);
    const given: InternalServiceRequest | undefined = asked[0];
    if (given === undefined || !('ImportAccountRecords' in given)) throw new Error('nothing was given');
    expect(given.ImportAccountRecords.records.records.map((r: AccountRecord): AccountRecord['key'] => r.key)).toEqual([{ Account: { cid: 7n } }, 'PageValues']);
  });
});
