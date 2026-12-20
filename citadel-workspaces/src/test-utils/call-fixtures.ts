/**
 * A call and a call context for component tests. The context's actions are spies; the call is a
 * plain CallState, so a test states exactly the call it is about.
 */
import { vi } from 'vitest';
import type { CallContextValue } from '@/lib/call/call-context';
import type { CallParticipant, CallState } from '@/lib/call/call-state';
import type { CallMediaKinds } from '@/types/p2p-commands';

export const AUDIO: CallMediaKinds = { audio: true, video: false, screen: false };
export const VIDEO: CallMediaKinds = { audio: true, video: true, screen: false };

export function callPerson(cid: bigint, over: Partial<CallParticipant> = {}): CallParticipant {
  return { cid, username: `user-${cid}`, status: 'active', media: AUDIO, speaking: false, ...over };
}

export function aCall(over: Partial<CallState> = {}, people: CallParticipant[] = [callPerson(2n)]): CallState {
  return {
    callId: 'c1',
    status: 'active',
    home: { kind: 'direct' },
    outgoing: true,
    caller: null,
    selfMedia: AUDIO,
    selfSpeaking: false,
    participants: new Map(people.map((p: CallParticipant): [bigint, CallParticipant] => [p.cid, p])),
    reason: null,
    ...over,
  };
}

export function callContext(over: Partial<CallContextValue> = {}): CallContextValue {
  return {
    call: null,
    localStream: null,
    remoteStreams: new Map(),
    remoteAudioStreams: new Map(),
    remoteScreenStreams: new Map<bigint, MediaStream>(),
    screenStream: null,
    qualities: new Map(),
    captureFailure: null,
    capability: { supported: true },
    startCall: vi.fn(async (): Promise<void> => {}),
    accept: vi.fn(async (): Promise<void> => {}),
    decline: vi.fn(async (): Promise<void> => {}),
    leave: vi.fn(async (): Promise<void> => {}),
    toggleMic: vi.fn(async (): Promise<void> => {}),
    toggleCamera: vi.fn(async (): Promise<void> => {}),
    toggleScreenShare: vi.fn(async (): Promise<void> => {}),
    annotate: (): void => {},
    videoQuality: 'auto',
    setVideoQuality: (): void => {},
    health: (): null => null,
    ...over,
  };
}
