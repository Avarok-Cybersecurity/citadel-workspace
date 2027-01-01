/**
 * A follower asks its leader what the agent said, over the instance channel,
 * and reads both capabilities from the ack. Real: askLeaderForCapabilities.
 * Stood in: the channel to the leader (a BroadcastChannel, absent in jsdom),
 * recorded and answered with what a leader's ack carries.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { askLeaderForCapabilities } from '@/lib/websocket-service/module-init';
import { instanceChannel } from '@/lib/multi-instance';
import { AGENT_NOT_CONNECTED, AgentNotConnectedError } from '@/lib/agent-conversations/agent-not-connected';

function leaderSays(data: unknown, status: 'processed' | 'error' = 'processed'): void {
  vi.spyOn(instanceChannel, 'sendToLeader').mockResolvedValue({ status, data, error: 'no leader' } as never);
}
afterEach((): void => { vi.restoreAllMocks(); });

describe('the follower\'s reading of the leader\'s ack', () => {
  it('takes both capabilities', async (): Promise<void> => {
    leaderSays({ supervisesP2p: true });
    expect(await askLeaderForCapabilities()).toEqual({ supervisesP2p: true, noticesHeard: false, stagesUploads: false, nativePicker: false, takesConsole: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, vpn: null, appNotices: false });
    leaderSays({ supervisesP2p: true });
    expect(await askLeaderForCapabilities()).toEqual({ supervisesP2p: true, noticesHeard: false, stagesUploads: false, nativePicker: false, takesConsole: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, vpn: null, appNotices: false });
    leaderSays({ supervisesP2p: false });
    expect(await askLeaderForCapabilities()).toEqual({ supervisesP2p: false, noticesHeard: false, stagesUploads: false, nativePicker: false, takesConsole: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, vpn: null, appNotices: false });
  });

  it.runIf(!__VPN__)('in a build without VPN, reads no VPN support whatever the leader says', async (): Promise<void> => {
    leaderSays({ vpn: 'Ready' });
    expect((await askLeaderForCapabilities()).vpn).toBeNull();
  });

  it.runIf(__VPN__)("takes the agent's VPN support, and refuses to guess at a value it does not know", async (): Promise<void> => {
    leaderSays({ vpn: 'Ready' });
    expect((await askLeaderForCapabilities()).vpn).toBe('Ready');
    leaderSays({ vpn: 'SomethingNewer' });
    expect((await askLeaderForCapabilities()).vpn).toBeNull();
  });

  it('reads a leader that does not say as not supervising', async (): Promise<void> => {
    leaderSays({});
    expect(await askLeaderForCapabilities()).toEqual({ supervisesP2p: false, noticesHeard: false, stagesUploads: false, nativePicker: false, takesConsole: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, vpn: null, appNotices: false });
  });

  it('takes whether the agent keeps apps\' notices, and a leader that does not say as not', async (): Promise<void> => {
    leaderSays({ supervisesP2p: false, appNotices: true });
    expect(await askLeaderForCapabilities()).toEqual({ supervisesP2p: false, noticesHeard: false, stagesUploads: false, nativePicker: false, takesConsole: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, vpn: null, appNotices: true });
    leaderSays({ supervisesP2p: false, appNotices: 'yes' });
    expect((await askLeaderForCapabilities()).appNotices).toBe(false);
  });

  it('takes whether the agent stages uploads', async (): Promise<void> => {
    leaderSays({ supervisesP2p: false, stagesUploads: true });
    expect(await askLeaderForCapabilities()).toEqual({ supervisesP2p: false, noticesHeard: false, stagesUploads: true, nativePicker: false, takesConsole: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, vpn: null, appNotices: false });
  });

  it('takes whether a notifier is attached to the agent, and a leader that does not say as none', async (): Promise<void> => {
    leaderSays({ supervisesP2p: false, noticesHeard: true, stagesUploads: false, takesConsole: false, servesApps: false });
    expect(await askLeaderForCapabilities()).toEqual({ supervisesP2p: false, noticesHeard: true, stagesUploads: false, nativePicker: false, takesConsole: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, vpn: null, appNotices: false });
    leaderSays({ supervisesP2p: false });
    expect(await askLeaderForCapabilities()).toEqual({ supervisesP2p: false, noticesHeard: false, stagesUploads: false, nativePicker: false, takesConsole: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, vpn: null, appNotices: false });
  });

  it('takes whether the agent serves apps, and a leader that does not say as no', async (): Promise<void> => {
    leaderSays({ supervisesP2p: false, servesApps: true });
    expect((await askLeaderForCapabilities()).servesApps).toBe(true);
    leaderSays({ supervisesP2p: false });
    expect((await askLeaderForCapabilities()).servesApps).toBe(false);
  });

  it('takes whether the agent keeps notes to self, and a leader that does not say as no', async (): Promise<void> => {
    leaderSays({ supervisesP2p: false, notesToSelf: true });
    expect((await askLeaderForCapabilities()).notesToSelf).toBe(true);
    leaderSays({ supervisesP2p: false });
    expect((await askLeaderForCapabilities()).notesToSelf).toBe(false);
  });

  it('takes whether the agent takes console lines, and a leader that does not say as no', async (): Promise<void> => {
    leaderSays({ supervisesP2p: false, takesConsole: true });
    expect((await askLeaderForCapabilities()).takesConsole).toBe(true);
    leaderSays({ supervisesP2p: false, takesConsole: 'yes' });
    expect((await askLeaderForCapabilities()).takesConsole).toBe(false);
  });

  it('reads an empty ack as neither', async (): Promise<void> => {
    leaderSays(undefined);
    expect(await askLeaderForCapabilities()).toEqual({ supervisesP2p: false, noticesHeard: false, stagesUploads: false, nativePicker: false, takesConsole: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, vpn: null, appNotices: false });
  });

  it('fails when the leader could not answer', async (): Promise<void> => {
    leaderSays(undefined, 'error');
    await expect(askLeaderForCapabilities()).rejects.toThrow('could not say');
  });

  it('says the agent is not connected when the leader said so, for the caller to show', async (): Promise<void> => {
    leaderSays({ code: AGENT_NOT_CONNECTED }, 'error');
    await expect(askLeaderForCapabilities()).rejects.toBeInstanceOf(AgentNotConnectedError);
  });
});
