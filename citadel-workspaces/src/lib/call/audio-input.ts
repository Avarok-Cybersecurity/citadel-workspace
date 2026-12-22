/**
 * Which microphone a call takes sound from: the list a person chooses from. The device list is
 * read through a port (audio-output.ts), so the rules here are plain functions.
 */
import { devicesOf, type AudioOutput, type DeviceListing, type MediaDevicesPort } from './audio-output';

/** An input device; '' is the system default. */
export type AudioInput = AudioOutput;

export const DEFAULT_INPUT_LABEL: string = 'System default';

export function inputsOf(devices: DeviceListing): AudioInput[] {
  return devicesOf(devices, 'audioinput', DEFAULT_INPUT_LABEL, 'Microphone');
}

export async function listInputs(port: MediaDevicesPort): Promise<AudioInput[]> {
  return inputsOf(await port.enumerateDevices());
}

/** The entry for the device the call uses, or the default when it is not in the list. */
export function chosenInput(inputs: readonly AudioInput[], deviceId: string | null): string {
  if (deviceId === null || deviceId === '') return '';
  return inputs.some((input: AudioInput): boolean => input.id === deviceId) ? deviceId : '';
}
