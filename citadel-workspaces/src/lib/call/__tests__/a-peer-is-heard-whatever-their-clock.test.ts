/**
 * A peer's decoded sound reaches the speaker stamped on the listener's clock, not the sender's.
 *
 * Chrome stamps a microphone with its page's age, and an audio element plays a track generator's
 * audio at its timestamp on the listening page's clock. Carried over unchanged, the stamps of a
 * person whose tab had been open longer than the listener's lay in the listener's future, and
 * that person was never heard (scripts/check-remote-audio-is-heard.mjs measures it in Chrome).
 *
 * Real: the sink and the timeline rule. Stood in for: the browser's track generator, MediaStream
 * and AudioData, none of which jsdom has; the stand-ins hold what was written and nothing else.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { createLocalStamps, type LocalStamps } from '../local-audio-clock';
import { createRemoteAudioSink, type RemoteAudioSink } from '../remote-stream';

const BLOCK_MICROS: number = 20_000;

/** As much of AudioData as the sink reads: mono f32 samples and a timestamp. */
class FakeAudioData {
  readonly format: string = 'f32-planar';
  readonly sampleRate: number;
  readonly numberOfFrames: number;
  readonly numberOfChannels: number = 1;
  readonly timestamp: number;
  readonly samples: Float32Array;
  closed: boolean = false;
  constructor(init: { sampleRate: number; numberOfFrames: number; timestamp: number; data: ArrayBufferView }) {
    this.sampleRate = init.sampleRate;
    this.numberOfFrames = init.numberOfFrames;
    this.timestamp = init.timestamp;
    this.samples = new Float32Array(init.data.buffer.slice(init.data.byteOffset, init.data.byteOffset + init.data.byteLength));
  }
  allocationSize(): number { return this.samples.byteLength; }
  copyTo(target: Uint8Array): void { target.set(new Uint8Array(this.samples.buffer)); }
  close(): void { this.closed = true; }
}

function block(timestamp: number, level: number): FakeAudioData {
  return new FakeAudioData({ sampleRate: 48_000, numberOfFrames: 960, timestamp, data: new Float32Array(960).fill(level) });
}

/** The sink over stand-in browser classes, the listener's clock, and what the speaker was handed. */
function listener(): { sink: RemoteAudioSink; clock: { micros: number }; played: FakeAudioData[] } {
  const played: FakeAudioData[] = [];
  const clock: { micros: number } = { micros: 5_000_000 };
  vi.stubGlobal('AudioData', FakeAudioData);
  vi.stubGlobal('MediaStream', class { constructor(readonly tracks: unknown[]) {} });
  vi.stubGlobal('MediaStreamTrackGenerator', class {
    readonly writable: { getWriter: () => { write: (data: FakeAudioData) => Promise<void>; close: () => Promise<void> } } = {
      getWriter: () => ({ write: async (data: FakeAudioData): Promise<void> => { played.push(data); }, close: async (): Promise<void> => undefined }),
    };
    stop(): void {}
  });
  return { sink: createRemoteAudioSink((): number => clock.micros), clock, played };
}

afterEach((): void => { vi.unstubAllGlobals(); });

describe('a peer\'s sound at the speaker', () => {
  it('is stamped on the listener\'s clock when the sender\'s page is ten minutes older', () => {
    const { sink, clock, played } = listener();
    const senderAhead: number = 600_000_000;
    for (let i: number = 0; i < 50; i += 1) {
      sink.write(block(clock.micros + senderAhead, 0.25) as unknown as AudioData);
      clock.micros += BLOCK_MICROS;
    }
    expect(played).toHaveLength(50);
    // Ahead of the clock is what an audio element holds back; not one block may be.
    expect(played.every((data: FakeAudioData, i: number): boolean => data.timestamp <= 5_000_000 + i * BLOCK_MICROS)).toBe(true);
    expect(played[0].timestamp).toBe(5_000_000);
    expect(played[49].timestamp).toBe(5_000_000 + 49 * BLOCK_MICROS);
  });

  it('carries the samples over untouched, and releases the block it replaced', () => {
    const { sink, played } = listener();
    const sent: FakeAudioData = block(900_000_000, 0.25);
    sink.write(sent as unknown as AudioData);
    expect([...played[0].samples]).toEqual([...sent.samples]);
    expect(played[0].numberOfFrames).toBe(960);
    expect(sent.closed).toBe(true);
  });
});

describe('a stream\'s timeline on the local clock', () => {
  const run = (stamps: LocalStamps, clock: { micros: number }, blocks: number, everyMicros: number): number[] =>
    Array.from({ length: blocks }, (): number => { const stamp: number = stamps.next(960, 48_000); clock.micros += everyMicros; return stamp; });

  it('follows block after block by their own length', () => {
    const clock: { micros: number } = { micros: 1_000_000 };
    expect(run(createLocalStamps((): number => clock.micros), clock, 4, BLOCK_MICROS)).toEqual([1_000_000, 1_020_000, 1_040_000, 1_060_000]);
  });

  it('is held at the clock when blocks arrive faster than they last', () => {
    const clock: { micros: number } = { micros: 1_000_000 };
    // A burst after a stall: twenty blocks in the time of two.
    const stamps: number[] = run(createLocalStamps((): number => clock.micros), clock, 20, BLOCK_MICROS / 10);
    stamps.forEach((stamp: number, i: number): void => expect(stamp).toBeLessThanOrEqual(1_000_000 + i * (BLOCK_MICROS / 10)));
  });

  it('falls behind after a loss and never steps forward to catch up', () => {
    const clock: { micros: number } = { micros: 1_000_000 };
    const stamps: LocalStamps = createLocalStamps((): number => clock.micros);
    run(stamps, clock, 3, BLOCK_MICROS);
    clock.micros += 5_000_000; // five seconds of blocks that never arrived
    expect(run(stamps, clock, 2, BLOCK_MICROS)).toEqual([1_060_000, 1_080_000]);
  });
});
