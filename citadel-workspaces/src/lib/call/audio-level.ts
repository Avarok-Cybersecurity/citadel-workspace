/**
 * The level of one block of sound: the RMS of its first channel.
 *
 * One meter per stream, for the microphone (speaking indicator, health readout) and for each
 * peer's decoded sound (health readout), so both are measured the same way.
 */
import { rmsOf } from './speaking-detector';
import { debugLog } from '@/lib/debug-config';

/** The level of `data`, or null where this browser will not hand it over as f32-planar. */
export type LevelMeter = (data: AudioData) => number | null;

export function createLevelMeter(stream: string): LevelMeter {
  /** Reused across blocks; copyTo allocates otherwise, tens of times a second. */
  let scratch: Float32Array | null = null;
  /** Set if copyTo throws once, so a bad format does not log per block. */
  let unavailable: boolean = false;
  return (data: AudioData): number | null => {
    if (unavailable) return null;
    try {
      const bytes: number = data.allocationSize({ planeIndex: 0, format: 'f32-planar' });
      const samples: number = bytes / Float32Array.BYTES_PER_ELEMENT;
      if (scratch === null || scratch.length < samples) scratch = new Float32Array(samples);
      const block: Float32Array = scratch.subarray(0, samples);
      data.copyTo(block, { planeIndex: 0, format: 'f32-planar' });
      return rmsOf(block);
    } catch (error) {
      // Only the measurement is lost, never the sound; stop trying and say so once.
      unavailable = true;
      debugLog('Call', `${stream} levels unavailable:`, error);
      return null;
    }
  };
}
