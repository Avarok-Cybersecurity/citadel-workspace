/**
 * The WorkspaceVpn port over the real inbound stream, decoded by the real workspace codec: what it
 * sends, that a node's cid arrives as a bigint (the switch compares it with the policy's), that an
 * answer on another session is not taken, and that a refusal rejects with its kind. Stood in:
 * `send` alone (the WebSocket service), playing the server's answer as the agent's envelope.
 */
import { describe, expect, it } from 'vitest';
import type { VpnAdvertisePolicy } from 'citadel-workspace-client-ts';
import { eventEmitter } from '@/lib/event-emitter';
import { movedBy, withAdvertised } from '../advertise';
import { VpnPolicyRefusedError, VpnUnknownToServerError, vpnPolicyPort, type VpnPolicyAnswer, type VpnWireRequest } from '../advertise-port';

const CID: bigint = 14741090851496596846n;
const POLICY: string = '{"Response":{"WorkspaceVpn":{"Policy":{"policy":{"advertised":[9001],"allow_citadel_relays":false},'
  + '"candidates":[{"cid":9001,"label":"Frankfurt","operator":"ops","region":"Germany","keeps":{"by_default":"Counts","days":7,"follows_workspace":false,"cannot_write":null},"online":true},'
  + '{"cid":9002,"label":"Lisbon","operator":"ops","region":null,"keeps":{"by_default":{"Connections":{"days":7}},"days":7,"follows_workspace":false,"cannot_write":null},"online":false}],"hosted":false,"own_turn":true,"records_default":false,"own_server":null}}}}';
const REFUSED: string = '{"Response":{"WorkspaceVpn":{"Refused":{"refusal":"Permission","reason":"Only admins can change this."}}}}';

/** What a server from before VPN answers any WorkspaceVpn request, whoever asks (its frame decoder). */
const olderServer = (variant: string): string =>
  JSON.stringify({ Response: { Error: `Invalid command. Failed serde_json deserialization: unknown variant \`${variant}\`, expected one of \`GetWorkspace\`, \`ListNodes\` at line 1 column 26` } });

const envelope = (cid: bigint, body: string): Record<string, unknown> =>
  ({ MessageNotification: { cid, peer_cid: 0n, request_id: 'server-side-id', message: new TextEncoder().encode(body) } });

function port(play: (request: VpnWireRequest) => Array<[bigint, string]>, sent: VpnWireRequest[]): ReturnType<typeof vpnPolicyPort> {
  return vpnPolicyPort(CID, {
    send: async (_cid: bigint, request: VpnWireRequest): Promise<void> => {
      sent.push(request);
      for (const [cid, body] of play(request)) queueMicrotask((): void => { eventEmitter.emit('websocket-message', envelope(cid, body)); });
    },
    timeoutMs: 500,
  });
}

describe("the admins' VPN policy port", () => {
  it("reads the policy, taking only this session's answer, with each cid a bigint", async () => {
    const sent: VpnWireRequest[] = [];
    const answer: VpnPolicyAnswer = await port((): Array<[bigint, string]> => [[5n, REFUSED], [CID, POLICY]], sent).read();
    expect(sent).toEqual([{ WorkspaceVpn: 'GetPolicy' }]);
    expect(answer.policy.advertised).toEqual([9001n]);
    expect(answer.candidates.map((c) => c.cid)).toEqual([9001n, 9002n]);
    expect(answer.candidates[1].keeps.by_default).toEqual({ Connections: { days: 7 } });
  });

  it('saves the whole policy, and a refusal rejects with its kind', async () => {
    const sent: VpnWireRequest[] = [];
    const policy: VpnAdvertisePolicy = { advertised: [9002n, 9001n], allow_citadel_relays: true };
    const failed: unknown = await port((): Array<[bigint, string]> => [[CID, REFUSED]], sent).save(policy).catch((e: unknown): unknown => e);
    expect(sent).toEqual([{ WorkspaceVpn: { SetPolicy: { policy } } }]);
    expect(failed).toBeInstanceOf(VpnPolicyRefusedError);
    expect((failed as VpnPolicyRefusedError).refusal).toBe('Permission');
  });

  it('the setting for connection records is a request of its own', async () => {
    const sent: VpnWireRequest[] = [];
    const answer: VpnPolicyAnswer = await port((): Array<[bigint, string]> => [[CID, POLICY.replace('"records_default":false', '"records_default":true')]], sent).keepRecords(true);
    expect(sent).toEqual([{ WorkspaceVpn: { SetRecordsDefault: { on: true } } }]);
    expect(answer.records_default).toBe(true);
  });

  it("a server from before VPN is told apart at once, by its error naming this request on this session", async () => {
    const failed: unknown = await port((): Array<[bigint, string]> => [[CID, olderServer('WorkspaceVpn')]], []).read().catch((e: unknown): unknown => e);
    expect(failed).toBeInstanceOf(VpnUnknownToServerError);
  });

  it("another request's error, or another session's, is not this request's answer", async () => {
    const played: Array<[bigint, string]> = [[CID, olderServer('ClaimNewFeatures')], [5n, olderServer('WorkspaceVpn')], [CID, POLICY]];
    expect((await port((): Array<[bigint, string]> => played, []).read()).candidates).toHaveLength(2);
  });
});

describe('the policy is edited whole', () => {
  const p: VpnAdvertisePolicy = { advertised: [1n, 2n, 3n], allow_citadel_relays: false };
  it('advertising appends, stopping removes, and only advertised nodes move', () => {
    expect(withAdvertised(p, 4n, true).advertised).toEqual([1n, 2n, 3n, 4n]);
    expect(withAdvertised(p, 2n, false).advertised).toEqual([1n, 3n]);
    expect(movedBy(p, 3n, -1).advertised).toEqual([1n, 3n, 2n]);
    expect(movedBy(p, 1n, -1)).toBe(p);
    expect(movedBy(p, 9n, 1)).toBe(p);
  });
});
