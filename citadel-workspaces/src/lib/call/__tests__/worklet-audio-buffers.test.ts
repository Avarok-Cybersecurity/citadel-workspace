/** The two pure halves of the audio worklets: what is played when, and how samples are chunked. */
import { describe, it, expect } from 'vitest';
import { PlayoutBuffer } from '../worklet-audio/playout-buffer';
import { SampleChunker } from '../worklet-audio/sample-chunker';

const ramp = (from: number, length: number): Float32Array => Float32Array.from({ length }, (_, i) => from + i);
const pull = (buffer: PlayoutBuffer, length: number): number[] => {
  const out: Float32Array = new Float32Array(length).fill(99);
  buffer.pull(out);
  return [...out];
};

describe('PlayoutBuffer', () => {
  it('plays nothing until it holds its target, then plays in order across chunks', () => {
    const buffer: PlayoutBuffer = new PlayoutBuffer(4, 100, 1000);
    buffer.push(ramp(1, 3));
    expect(pull(buffer, 2)).toEqual([0, 0]);
    buffer.push(ramp(4, 3));
    expect(pull(buffer, 4)).toEqual([1, 2, 3, 4]);
    expect(buffer.heldSamples).toBe(2);
  });

  it('plays silence when it runs dry, and gathers its target again before resuming', () => {
    const buffer: PlayoutBuffer = new PlayoutBuffer(2, 100, 1000);
    buffer.push(ramp(1, 2));
    expect(pull(buffer, 4)).toEqual([1, 2, 0, 0]);
    buffer.push(ramp(3, 1));
    expect(pull(buffer, 1)).toEqual([0]);
    buffer.push(ramp(4, 1));
    expect(pull(buffer, 2)).toEqual([3, 4]);
  });

  it('drops the oldest sound, not the newest, when it holds too much', () => {
    const buffer: PlayoutBuffer = new PlayoutBuffer(2, 5, 1000);
    buffer.push(ramp(1, 3));
    buffer.push(ramp(4, 3));
    expect(pull(buffer, 3)).toEqual([5, 6, 0]);
  });

  it('works off the delay a burst left behind', () => {
    const buffer: PlayoutBuffer = new PlayoutBuffer(2, 100, 8);
    buffer.push(ramp(1, 12));
    for (let i: number = 0; i < 4; i++) {
      buffer.push(ramp(13 + i * 2, 2));
      pull(buffer, 2);
    }
    expect(buffer.heldSamples).toBe(2);
  });
});

describe('SampleChunker', () => {
  it('emits whole chunks, each its own buffer, carrying the rest over', () => {
    const chunks: Float32Array[] = [];
    const chunker: SampleChunker = new SampleChunker(4, (chunk) => chunks.push(chunk));
    chunker.push(ramp(1, 3));
    expect(chunks).toHaveLength(0);
    chunker.push(ramp(4, 6));
    expect(chunks.map((c) => [...c])).toEqual([[1, 2, 3, 4], [5, 6, 7, 8]]);
    expect(chunks[0].buffer).not.toBe(chunks[1].buffer);
  });
});
