import { beforeEach, describe, expect, it } from 'vitest';
import { installTextForgetting } from '../forget-text-on-sign-out';

describe('what an account typed and did not send', () => {
  let hear: (message: unknown) => void;
  let forgotten: bigint[];
  beforeEach((): void => {
    forgotten = [];
    installTextForgetting({ onWire: (heard): void => { hear = heard; }, forget: async (cid): Promise<void> => { forgotten.push(cid); }, failed: (): void => undefined });
  });

  it.each([['DisconnectNotification'], ['DeregisterSuccess'], ['RemoveLocalAccountSuccess']])('goes with %s', (kind: string) => {
    hear({ [kind]: { cid: 7n, request_id: null } });
    expect(forgotten).toEqual([7n]);
  });

  it('stays when a contact leaves', () => {
    hear({ DisconnectNotification: { cid: 7n, peer_cid: 8n } });
    expect(forgotten).toEqual([]);
  });

  it('stays when the agent gave up on the server, and goes with the sign-out after it', () => {
    hear({ ServerReconnectFailed: { cid: 7n } });
    hear({ DisconnectNotification: { cid: 7n } });
    expect(forgotten).toEqual([]);
    hear({ DisconnectNotification: { cid: 7n } });
    expect(forgotten).toEqual([7n]);
  });
});
