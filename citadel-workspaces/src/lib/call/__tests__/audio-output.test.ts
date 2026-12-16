import { describe, expect, it } from 'vitest';
import { DEFAULT_OUTPUT_LABEL, canChooseOutput, listOutputs, outputLabel, outputsOf, type AudioOutput } from '../audio-output';

const device = (kind: MediaDeviceKind, deviceId: string, label: string): MediaDeviceInfo =>
  ({ kind, deviceId, label, groupId: '', toJSON: () => ({}) }) as MediaDeviceInfo;

describe('audio output', () => {
  it('is offered only where the browser can route an element’s audio', () => {
    expect(canChooseOutput({ setSinkId: () => undefined })).toBe(true);
    expect(canChooseOutput({})).toBe(false);
    expect(canChooseOutput(undefined)).toBe(false);
  });

  it('lists speakers only, the default first, unnamed ones numbered', () => {
    const outputs: AudioOutput[] = outputsOf([
      device('audioinput', 'mic', 'Mic'),
      device('audiooutput', 'default', 'Default'),
      device('audiooutput', 'a', 'Headphones'),
      device('audiooutput', 'b', ''),
    ]);
    expect(outputs).toEqual([
      { id: '', label: DEFAULT_OUTPUT_LABEL },
      { id: 'a', label: 'Headphones' },
      { id: 'b', label: 'Speaker 2' },
    ]);
  });

  it('reads the list through its port', async () => {
    const outputs: AudioOutput[] = await listOutputs({ enumerateDevices: async () => [device('audiooutput', 'a', 'Desk')] });
    expect(outputs.map((o) => o.label)).toEqual([DEFAULT_OUTPUT_LABEL, 'Desk']);
  });

  it('falls back to the default label when the chosen device is gone', () => {
    expect(outputLabel([{ id: '', label: DEFAULT_OUTPUT_LABEL }], 'gone')).toBe(DEFAULT_OUTPUT_LABEL);
  });
});
