/**
 * Choosing another microphone mid-call (microphone-switch.ts, CapturePump.replaceAudio): the new
 * device's track replaces the old in the stream and the pump, the mute carries over, the old device
 * is released, and a refusal is named rather than swallowed.
 *
 * Stand-ins, and why: jsdom has no getUserMedia, MediaStream or MediaStreamTrackProcessor, so the
 * capture is the host's `acquire` port and the tracks and stream are plain objects with the fields
 * the switch touches. The switch and the pump themselves are the production code.
 */
import { describe, it, expect, vi, afterEach, type Mock } from 'vitest';
import { microphoneConstraints, switchMicrophone, type MicrophoneSwitchHost } from '../microphone-switch';
import { CapturePump } from '../capture-pump';
import { MICROPHONE_CONSTRAINTS } from '../media-capture';

interface FakeReader { read: () => Promise<unknown>; cancel: Mock }
interface FakeTrack { kind: 'audio'; id: string; enabled: boolean; stop: Mock; addEventListener: Mock }

const track = (id: string, enabled: boolean = true): FakeTrack => ({ kind: 'audio', id, enabled, stop: vi.fn(), addEventListener: vi.fn() });

function stream(tracks: FakeTrack[]): MediaStream {
  const held: FakeTrack[] = [...tracks];
  return {
    getTracks: () => [...held],
    getAudioTracks: () => [...held],
    getVideoTracks: () => [],
    removeTrack: (t: FakeTrack): void => { held.splice(held.indexOf(t), 1); },
    addTrack: (t: FakeTrack): void => { held.push(t); },
  } as unknown as MediaStream;
}

type SwitchHost = MicrophoneSwitchHost & { replaced: FakeTrack[] };

function host(local: MediaStream | null, captured: Promise<MediaStream>, closed: boolean = false): SwitchHost {
  const replaced: FakeTrack[] = [];
  return {
    replaced,
    isClosed: () => closed,
    stream: () => local,
    pump: () => ({ replaceAudio: (t: MediaStreamTrack): void => { replaced.push(t as unknown as FakeTrack); } }),
    onTrackEnded: vi.fn(),
    acquire: () => captured,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('switching the microphone', () => {
  it('asks for exactly the chosen device with the call\'s own processing, and for the default by no id', () => {
    expect(microphoneConstraints('headset')).toEqual({ audio: { ...MICROPHONE_CONSTRAINTS, deviceId: { exact: 'headset' } }, video: false });
    expect(microphoneConstraints('')).toEqual({ audio: MICROPHONE_CONSTRAINTS, video: false });
  });

  it('puts the new track in the stream and the pump and releases the old one', async () => {
    const old: FakeTrack = track('built-in');
    const local: MediaStream = stream([old]);
    const next: FakeTrack = track('headset');
    const h: SwitchHost = host(local, Promise.resolve(stream([next])));
    expect(await switchMicrophone('headset', h)).toBeNull();
    expect(local.getAudioTracks()).toEqual([next]);
    expect(h.replaced).toEqual([next]);
    expect(old.stop).toHaveBeenCalled();
    expect(next.stop).not.toHaveBeenCalled();
    expect(next.addEventListener).toHaveBeenCalledWith('ended', expect.any(Function));
  });

  it('keeps a muted person muted on the new device', async () => {
    const next: FakeTrack = track('headset');
    await switchMicrophone('headset', host(stream([track('built-in', false)]), Promise.resolve(stream([next]))));
    expect(next.enabled).toBe(false);
  });

  it('names a refusal and leaves the call on its old device', async () => {
    const old: FakeTrack = track('built-in');
    const local: MediaStream = stream([old]);
    const h: SwitchHost = host(local, Promise.reject(new DOMException('busy', 'NotReadableError')));
    expect((await switchMicrophone('headset', h))?.kind).toBe('device-in-use');
    expect(local.getAudioTracks()).toEqual([old]);
    expect(old.stop).not.toHaveBeenCalled();
    expect(h.replaced).toEqual([]);
  });

  it('releases the new device when the call ended while it opened', async () => {
    const next: FakeTrack = track('headset');
    const old: FakeTrack = track('built-in');
    expect(await switchMicrophone('headset', host(stream([old]), Promise.resolve(stream([next])), true))).toBeNull();
    expect(next.stop).toHaveBeenCalled();
    expect(old.stop).not.toHaveBeenCalled();
  });
});

describe('the capture pump', () => {
  it('stops reading the old microphone when another replaces it, and reads the new one', () => {
    const readers: Array<{ track: unknown; cancel: Mock }> = [];
    vi.stubGlobal('MediaStreamTrackProcessor', class {
      readable: { getReader: () => FakeReader };
      constructor(init: { track: unknown }) {
        const reader: FakeReader = { read: (): Promise<unknown> => new Promise((): void => {}), cancel: vi.fn().mockResolvedValue(undefined) };
        readers.push({ track: init.track, cancel: reader.cancel });
        this.readable = { getReader: (): FakeReader => reader };
      }
    });
    const pump: CapturePump = new CapturePump({ onVideoFrame: vi.fn(), onAudioData: vi.fn() });
    const first: FakeTrack = track('built-in');
    const second: FakeTrack = track('headset');
    pump.start(stream([first]));
    pump.replaceAudio(second as unknown as MediaStreamTrack);
    expect(readers.map((r) => r.track)).toEqual([first, second]);
    expect(readers[0].cancel).toHaveBeenCalled();
    expect(readers[1].cancel).not.toHaveBeenCalled();
    pump.stop();
    expect(readers[1].cancel).toHaveBeenCalled();
  });
});
