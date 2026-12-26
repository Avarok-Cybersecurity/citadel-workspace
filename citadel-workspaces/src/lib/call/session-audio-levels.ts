/**
 * Turns captured `AudioData` into speaking/not-speaking changes.
 *
 * Split from CallSession because it is the only part of the speaking indicator
 * that needs WebCodecs: the decision itself is pure and lives in
 * `speaking-detector`, and keeping the two apart is what lets the thresholds be
 * tested without a browser.
 */
import { createSpeakingDetector, type SpeakingDetector } from './speaking-detector';
import { createLevelMeter, type LevelMeter } from './audio-level';

export interface AudioLevelReporter {
  /** Measures one block. Calls back only when the state CHANGES. */
  observe(data: AudioData): void;
}

export function createAudioLevelReporter(
  onSpeakingChanged: (speaking: boolean) => void,
  /** Every block's level and format, for the call's health readout. */
  onLevel: (rms: number, format: { sampleRate: number; channels: number }) => void,
): AudioLevelReporter {
  const detector: SpeakingDetector = createSpeakingDetector();
  // A format this browser will not measure leaves the call unaffected -- only the indicator.
  const meter: LevelMeter = createLevelMeter('Microphone');

  return {
    observe(data: AudioData): void {
      const level: number | null = meter(data);
      if (level === null) return;
      onLevel(level, { sampleRate: data.sampleRate, channels: data.numberOfChannels });
      const changed: boolean | null = detector.observe(level, Date.now());
      if (changed !== null) onSpeakingChanged(changed);
    },
  };
}
