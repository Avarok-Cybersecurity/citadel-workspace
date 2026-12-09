/**
 * The frame reader the never-hold proof counts Connects with (prove-the-screen-is-never-held.mjs):
 * a miscount there would make "exactly once" pass or fail for the wrong reason.
 */
import { describe, expect, it } from 'vitest';
import { countClientFrames } from '../lib/websocket-frame-count.mjs';

type Feed = (chunk: Buffer) => void;

function framed(text: string, mask: number[] = [1, 2, 3, 4], fin: boolean = true, opcode: number = 0x1): Buffer {
  const payload: Buffer = Buffer.from(text, 'utf8');
  const first: number = (fin ? 0x80 : 0) | opcode;
  const head: Buffer = payload.length < 126
    ? Buffer.from([first, 0x80 | payload.length])
    : Buffer.from([first, 0x80 | 126, payload.length >> 8, payload.length & 0xff]);
  const body: Buffer = Buffer.from(payload.map((b: number, i: number): number => b ^ mask[i % 4]));
  return Buffer.concat([head, Buffer.from(mask), body]);
}

const UPGRADE: Buffer = Buffer.from('GET /ws HTTP/1.1\r\nUpgrade: websocket\r\n\r\n');

describe('countClientFrames', () => {
  it('reads each message after the upgrade, however the bytes are split', () => {
    const seen: string[] = [];
    const feed: Feed = countClientFrames((t: string): void => { seen.push(t); });
    const long: string = `{"Connect":{"username":"${'x'.repeat(300)}"}}`;
    const all: Buffer = Buffer.concat([UPGRADE, framed('{"GetSessions":{}}'), framed(long)]);
    for (let i: number = 0; i < all.length; i += 7) feed(all.subarray(i, i + 7));
    expect(seen).toEqual(['{"GetSessions":{}}', long]);
  });

  it('joins a fragmented message once, at its final frame', () => {
    const seen: string[] = [];
    const feed: Feed = countClientFrames((t: string): void => { seen.push(t); });
    feed(Buffer.concat([UPGRADE, framed('{"Conn', [9, 8, 7, 6], false, 0x1), framed('ect":{}}', [5, 5, 5, 5], true, 0x0)]));
    expect(seen).toEqual(['{"Connect":{}}']);
  });

  it('ignores control frames', () => {
    const seen: string[] = [];
    const feed: Feed = countClientFrames((t: string): void => { seen.push(t); });
    feed(Buffer.concat([UPGRADE, framed('', [1, 1, 1, 1], true, 0x9), framed('{"Connect":{}}')]));
    expect(seen).toEqual(['{"Connect":{}}']);
  });
});
