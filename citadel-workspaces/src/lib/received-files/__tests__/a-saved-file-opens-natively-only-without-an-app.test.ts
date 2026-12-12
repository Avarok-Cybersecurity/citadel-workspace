/**
 * A file the agent saved: a Citadel App that opens its type keeps that path; otherwise Open, by
 * the installed agent, or by the browser where the agent is in the page. The agent's request names the file by
 * the key it reported and no other path, and every refusal becomes a sentence.
 */
import { describe, expect, it } from 'vitest';
import { agentFileActionAnswer, agentFileActionRequest, refusalSentence, type AgentFileAnswer, type AgentFileKey } from '../agent-file-action';
import { savedFileOffer } from '../saved-file-offer';
import { handToBrowser, type HandoffIO } from '../browser-handoff';
import type { SavedFile } from '@/lib/document-files';

const KEY: AgentFileKey = { cid: 7n, peerCid: 9n, savedPath: '/agent/transfers/9/report.pdf', transfer: 11n };

describe('savedFileOffer', () => {
  it('keeps the app path where a Citadel App opens the type', () => {
    expect(savedFileOffer({ key: KEY, appsOpening: 1, access: 'computer' })).toEqual({ kind: 'app' });
  });
  it('offers the agent where no app does, on a computer', () => {
    expect(savedFileOffer({ key: KEY, appsOpening: 0, access: 'computer' })).toEqual({ kind: 'agent', key: KEY });
  });
  it('hands off to the browser where the agent is in the page', () => {
    expect(savedFileOffer({ key: KEY, appsOpening: 0, access: 'browser' })).toEqual({ kind: 'browser', key: KEY });
  });
  it('offers nothing when the agent reported no path', () => {
    expect(savedFileOffer({ key: null, appsOpening: 0, access: 'computer' })).toEqual({ kind: 'none' });
  });
});

describe('the ReceivedFileAction request and its answer', () => {
  it('names the file by the reported key, and the action', () => {
    expect(agentFileActionRequest('r1', KEY, 'Open')).toEqual({
      ReceivedFileAction: { request_id: 'r1', cid: 7n, peer_cid: 9n, virtual_directory: '/agent/transfers/9/report.pdf', action: 'Open', object_id: 11n },
    });
  });
  it('reads its own answer and ignores another request\'s', () => {
    const success: Record<string, unknown> = { ReceivedFileActionSuccess: { cid: 7n, request_id: 'r1', action: 'Inspect', openable: false } };
    expect(agentFileActionAnswer(success, 'r1')).toEqual({ kind: 'done', openable: false });
    expect(agentFileActionAnswer(success, 'r2')).toBeNull();
  });
  it('turns a refusal into a sentence, never the raw value', () => {
    const answer: AgentFileAnswer | null = agentFileActionAnswer({ ReceivedFileActionFailure: { cid: 7n, request_id: 'r1', action: 'Open', refusal: 'Executable', message: 'executable type' } }, 'r1');
    expect(answer?.kind).toBe('refused');
    if (answer?.kind !== 'refused') return;
    expect(refusalSentence(answer)).toMatch(/program or script.*Reveal in folder/);
  });
  it('says in the agent\'s words that the other agent of this device has the file', () => {
    const answer: AgentFileAnswer | null = agentFileActionAnswer({ ReceivedFileActionFailure: { request_id: 'r1', refusal: 'HeldElsewhere', message: 'It is still in the browser.' } }, 'r1');
    expect(answer?.kind === 'refused' && refusalSentence(answer)).toBe('It is still in the browser.');
  });
  it('reads an unknown refusal as a launch failure with the agent\'s words', () => {
    const answer: AgentFileAnswer | null = agentFileActionAnswer({ ReceivedFileActionFailure: { request_id: 'r1', refusal: 'Novel', message: 'disk on fire' } }, 'r1');
    expect(answer).toEqual({ kind: 'refused', refusal: 'LaunchFailed', message: 'disk on fire' });
  });
});

function handoff(canShare: boolean, share: () => Promise<void>): { io: HandoffIO; saved: SavedFile[]; shared: SavedFile[] } {
  const saved: SavedFile[] = [];
  const shared: SavedFile[] = [];
  const bytes: Uint8Array = new TextEncoder().encode('%PDF-1.7 hello');
  const io: HandoffIO = {
    readChunk: async (_key: AgentFileKey, offset: bigint) => ({ totalSize: BigInt(bytes.length), offset, data: offset === 0n ? bytes : new Uint8Array() }),
    canShare: (): boolean => canShare,
    share: async (file: SavedFile): Promise<void> => { shared.push(file); await share(); },
    save: (file: SavedFile): void => { saved.push(file); },
    large: { limit: null, open: async (): Promise<null> => null },
  };
  return { io, saved, shared };
}

describe('Open with the agent in the page', () => {
  it('hands the file to the share sheet where the browser takes files', async () => {
    const { io, shared, saved } = handoff(true, async () => undefined);
    expect(await handToBrowser('report.pdf', 14n, KEY, io)).toBe('shared');
    expect(shared.map((f) => f.name)).toEqual(['report.pdf']);
    expect(saved).toEqual([]);
  });
  it('downloads it where the browser cannot share files', async () => {
    const { io, saved } = handoff(false, async () => undefined);
    expect(await handToBrowser('report.pdf', 14n, KEY, io)).toBe('downloaded');
    expect(saved.map((f) => f.mime)).toEqual(['application/pdf']);
  });
  it('takes a dismissed share sheet as a choice, not a failure', async () => {
    const abort: Error = Object.assign(new Error('dismissed'), { name: 'AbortError' });
    const { io } = handoff(true, async () => { throw abort; });
    expect(await handToBrowser('report.pdf', 14n, KEY, io)).toBe('cancelled');
  });
});
