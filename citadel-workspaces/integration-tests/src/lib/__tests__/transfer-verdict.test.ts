/**
 * test:file-transfer passed while checking nothing: a send the agent refused printed as
 * "REAL PROTOCOL WORKS: PASS", and the content check could not run and was "secondary". Each of
 * those must now fail it.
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

describe('the verdict of test:file-transfer', () => {
  it('passes when every file arrived byte for byte', () => {
    expect(judgeFileTransfers(SENT)).toEqual({ passed: true, failures: [] });
  });

  it('fails a send the agent refused, even if everything else looks fine', () => {
    const refused: FileOutcome = { ...SENT[0], send: { taken: false, reason: REFUSAL } };
    const verdict = judgeFileTransfers([refused, SENT[1]]);
    expect(verdict.passed).toBe(false);
    expect(verdict.failures).toEqual([`test-transfer.txt: the send was refused: ${REFUSAL}`]);
  });

  it('fails when the received bytes differ from the sent ones', () => {
    const corrupted: FileOutcome = { ...SENT[0], receivedBytes: bytes('hellp') };
    const verdict = judgeFileTransfers([corrupted, SENT[1]]);
    expect(verdict.passed).toBe(false);
    expect(verdict.failures).toEqual(['test-transfer.txt: received 5 bytes that differ from the 5 sent']);
  });

  it('fails a truncated file', () => {
    const truncated: FileOutcome = { ...SENT[0], receivedBytes: bytes('hell') };
    expect(judgeFileTransfers([truncated, SENT[1]]).passed).toBe(false);
  });

  it('fails a completed file the receiver could not download', () => {
    const unread: FileOutcome = { ...SENT[0], receivedBytes: null };
    expect(judgeFileTransfers([unread, SENT[1]]).failures)
      .toEqual(['test-transfer.txt: completed, but the receiver could not download it']);
  });

  it('fails a file that was never offered, or never completed', () => {
    expect(judgeFileTransfers([{ ...SENT[0], offered: false }, SENT[1]]).passed).toBe(false);
    expect(judgeFileTransfers([{ ...SENT[0], completed: false }, SENT[1]]).passed).toBe(false);
  });


  it('fails when nothing was sent at all', () => {
    expect(judgeFileTransfers([]).passed).toBe(false);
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
