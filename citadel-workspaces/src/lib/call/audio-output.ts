/**
 * Which speaker a call plays through.
 *
 * Only where the browser can route an element's audio (HTMLMediaElement.setSinkId); Safari and
 * Firefox on iOS cannot, and there the control is not drawn at all rather than drawn dead.
 * The device list is read through a port, so the rules here are plain functions.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

export interface AudioOutput {
  /** The device id; '' is the system default. */
  id: string;
  label: string;
}

/** The one I/O this module needs: the browser's device list. */
export interface MediaDevicesPort {
  enumerateDevices: () => Promise<MediaDeviceInfo[]>;
}

/** The chosen output for this tab; '' follows the system default. */
export const chosenOutput: ValueStore<string> = createValueStore<string>('call-audio-output', '');

export const DEFAULT_OUTPUT_LABEL: string = 'This device';

export function canChooseOutput(proto: object | undefined): boolean {
  return proto !== undefined && 'setSinkId' in proto;
}

export type DeviceListing = readonly Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>[];

/**
 * Devices of `kind` as a person reads them: the system default first (id ''), then each device
 * once, unnamed ones numbered rather than blank. 'default' is the browser's alias of one of them.
 */
export function devicesOf(devices: DeviceListing, kind: MediaDeviceKind, defaultLabel: string, unnamed: string): AudioOutput[] {
  const named: AudioOutput[] = devices
    .filter((d): boolean => d.kind === kind && d.deviceId !== 'default' && d.deviceId !== '')
    .map((d, i: number): AudioOutput => ({ id: d.deviceId, label: d.label || `${unnamed} ${i + 1}` }));
  return [{ id: '', label: defaultLabel }, ...named];
}

export function outputsOf(devices: DeviceListing): AudioOutput[] {
  return devicesOf(devices, 'audiooutput', DEFAULT_OUTPUT_LABEL, 'Speaker');
}

export async function listOutputs(port: MediaDevicesPort): Promise<AudioOutput[]> {
  return outputsOf(await port.enumerateDevices());
}

/** The label of the chosen output, falling back to the default's when it is gone. */
export function outputLabel(outputs: readonly AudioOutput[], id: string): string {
  return outputs.find((o: AudioOutput): boolean => o.id === id)?.label ?? DEFAULT_OUTPUT_LABEL;
}
