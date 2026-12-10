/**
 * test:file-transfer passed while checking nothing: a send the agent refused printed as
 * "REAL PROTOCOL WORKS: PASS", the content check could not run and was "secondary", and a
 * FILES list missing a file was not part of the verdict. Each of those must now fail it.
 */
import { describe, it, expect } from 'vitest';
import { judgeFileTransfers, sendRefusalIn, type FileOutcome } from '../transfer-verdict.js';

const REFUSAL: string = "SendFile source must be a file chosen through this session's file picker. "
  + 'Use PickFile first and send the resulting PickFileRef, or send the bytes as ByteContents.';

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function arrived(name: string, content: string): FileOutcome {
  return { name, sentBytes: bytes(content), send: { taken: true }, offered: true, completed: true, receivedBytes: bytes(content) };
}

const SENT: readonly FileOutcome[] = [arrived('test-transfer.txt', 'hello'), arrived('transfer-1.txt', 'one')];
const LISTED: readonly string[] = ['transfer-1.txt', 'test-transfer.txt'];

describe('the verdict of test:file-transfer', () => {
  it('passes when every file arrived byte for byte and the FILES list shows them newest first', () => {
    expect(judgeFileTransfers(SENT, LISTED)).toEqual({ passed: true, failures: [] });
  });

  it('fails a send the agent refused, even if everything else looks fine', () => {
    const refused: FileOutcome = { ...SENT[0], send: { taken: false, reason: REFUSAL } };
    const verdict = judgeFileTransfers([refused, SENT[1]], LISTED);
    expect(verdict.passed).toBe(false);
    expect(verdict.failures).toEqual([`test-transfer.txt: the send was refused: ${REFUSAL}`]);
  });

  it('fails when the received bytes differ from the sent ones', () => {
    const corrupted: FileOutcome = { ...SENT[0], receivedBytes: bytes('hellp') };
    const verdict = judgeFileTransfers([corrupted, SENT[1]], LISTED);
    expect(verdict.passed).toBe(false);
    expect(verdict.failures).toEqual(['test-transfer.txt: received 5 bytes that differ from the 5 sent']);
  });

  it('fails a truncated file', () => {
    const truncated: FileOutcome = { ...SENT[0], receivedBytes: bytes('hell') };
    expect(judgeFileTransfers([truncated, SENT[1]], LISTED).passed).toBe(false);
  });

  it('fails a completed file the receiver could not download', () => {
    const unread: FileOutcome = { ...SENT[0], receivedBytes: null };
    expect(judgeFileTransfers([unread, SENT[1]], LISTED).failures)
      .toEqual(['test-transfer.txt: completed, but the receiver could not download it']);
  });

  it('fails a file that was never offered, or never completed', () => {
    expect(judgeFileTransfers([{ ...SENT[0], offered: false }, SENT[1]], LISTED).passed).toBe(false);
    expect(judgeFileTransfers([{ ...SENT[0], completed: false }, SENT[1]], LISTED).passed).toBe(false);
  });

  it('fails a FILES list missing the first file sent: the shape CI showed', () => {
    const verdict = judgeFileTransfers(SENT, ['transfer-1.txt']);
    expect(verdict.passed).toBe(false);
    expect(verdict.failures).toEqual(['the FILES list shows [transfer-1.txt], expected [transfer-1.txt, test-transfer.txt]']);
  });

  it('fails a FILES list in the wrong order, or with a file nobody sent', () => {
    expect(judgeFileTransfers(SENT, ['test-transfer.txt', 'transfer-1.txt']).passed).toBe(false);
    expect(judgeFileTransfers(SENT, [...LISTED, 'stranger.txt']).passed).toBe(false);
  });

  it('fails when nothing was sent at all', () => {
    expect(judgeFileTransfers([], []).passed).toBe(false);
  });
});

describe('reading a refusal off the agent socket', () => {
  it('takes the reason out of a SendFileRequestFailure frame', () => {
    const frame: string = JSON.stringify({ SendFileRequestFailure: { cid: 1, message: REFUSAL, request_id: null } });
    expect(sendRefusalIn(frame)).toBe(REFUSAL);
  });

  it('ignores every other frame, including a success', () => {
    expect(sendRefusalIn(JSON.stringify({ SendFileRequestSuccess: { cid: 1, request_id: null } }))).toBeNull();
    expect(sendRefusalIn('{"MessageNotification":{"message":"SendFile"}}')).toBeNull();
  });

  it('still counts a failure frame it cannot parse as a refusal', () => {
    expect(sendRefusalIn('{"SendFileRequestFailure": oops')).not.toBeNull();
  });
});
