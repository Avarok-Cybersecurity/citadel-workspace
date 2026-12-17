/**
 * The collapsed call's rules, without React: when the stage opens and closes, what the header says,
 * and who leads a group's stack.
 */
import { describe, expect, it } from 'vitest';
import {
  COLLAPSE_GRACE_MS, SPEAKER_HOLD_MS, callLayoutMode, callPhase, callStatusWords, collapseDueIn, hasVisualMedia,
  inCallCount, isReconnecting, mutedNote, nextFront, phaseAnnouncement, stackFaces, stageShown, type FrontPick,
} from '../call-layout-mode';
import type { CallParticipant, CallState } from '../call-state';
import type { ConnectionQuality } from '@/components/call/ParticipantTile';

const AUDIO: CallState['selfMedia'] = { audio: true, video: false, screen: false };

function person(cid: bigint, over: Partial<CallParticipant> = {}): CallParticipant {
  return { cid, username: `p${cid}`, status: 'active', media: AUDIO, speaking: false, ...over };
}

function call(over: Partial<CallState> = {}, people: CallParticipant[] = [person(2n)]): CallState {
  return {
    callId: 'c', status: 'active', home: { kind: 'direct' }, outgoing: true, caller: null, selfMedia: AUDIO,
    selfSpeaking: false, participants: new Map(people.map((p: CallParticipant) => [p.cid, p])), reason: null, ...over,
  };
}

describe('collapsed or expanded', () => {
  it('is collapsed for an audio-only call', () => {
    expect(hasVisualMedia(call())).toBe(false);
    expect(callLayoutMode({ visual: false, lastVisualAt: null, now: 0, hiddenByChoice: false })).toBe('collapsed');
  });

  it('expands when anyone turns a camera on, or shares a screen', () => {
    expect(hasVisualMedia(call({ selfMedia: { ...AUDIO, video: true } }))).toBe(true);
    expect(hasVisualMedia(call({}, [person(2n, { media: { ...AUDIO, screen: true } })]))).toBe(true);
    expect(callLayoutMode({ visual: true, lastVisualAt: 0, now: 0, hiddenByChoice: false })).toBe('expanded');
  });

  it('ignores the camera of someone who already left', () => {
    expect(hasVisualMedia(call({}, [person(2n, { status: 'left', media: { ...AUDIO, video: true } })]))).toBe(false);
  });

  it('stays expanded through the grace period after the last camera turns off, then collapses', () => {
    const at = (now: number): string => callLayoutMode({ visual: false, lastVisualAt: 1000, now, hiddenByChoice: false });
    expect(at(1000 + COLLAPSE_GRACE_MS - 1)).toBe('expanded');
    expect(at(1000 + COLLAPSE_GRACE_MS)).toBe('collapsed');
    expect(collapseDueIn({ visual: false, lastVisualAt: 1000, now: 1500 })).toBe(COLLAPSE_GRACE_MS - 500);
    expect(collapseDueIn({ visual: true, lastVisualAt: 1000, now: 1500 })).toBeNull();
  });

  it('collapses when the person hides the video themselves', () => {
    expect(callLayoutMode({ visual: true, lastVisualAt: 0, now: 0, hiddenByChoice: true })).toBe('collapsed');
  });

  it('always shows the stage for a failure, never for a call still ringing in', () => {
    expect(stageShown('failed', 'collapsed')).toBe(true);
    expect(stageShown('ringing-in', 'expanded')).toBe(false);
    expect(stageShown('active', 'collapsed')).toBe(false);
    expect(stageShown('active', 'expanded')).toBe(true);
  });
});

describe('what the header says', () => {
  const lost: Map<bigint, ConnectionQuality> = new Map([[2n, 'lost'], [3n, 'lost']]);

  it('reads reconnecting from a 1:1 peer whose link is lost, and only then', () => {
    expect(isReconnecting(call(), lost)).toBe(true);
    expect(isReconnecting(call(), new Map([[2n, 'poor']]))).toBe(false);
    expect(callPhase(call(), lost)).toBe('reconnecting');
  });

  it('reads reconnecting in a group only when every answered peer is lost', () => {
    const group: CallState = call({}, [person(2n), person(3n), person(4n, { status: 'invited' })]);
    expect(isReconnecting(group, lost)).toBe(true);
    expect(isReconnecting(group, new Map([[2n, 'lost'], [3n, 'good']]))).toBe(false);
  });

  it('counts answered people and yourself, never someone still ringing', () => {
    expect(inCallCount(call({}, [person(2n), person(3n, { status: 'invited' })]))).toBe(2);
  });

  it('says what state the call is in', () => {
    const words = (phase: Parameters<typeof callStatusWords>[0]['phase'], over: object = {}): string =>
      callStatusWords({ phase, group: false, count: 2, slow: false, video: false, ...over });
    expect(words('ringing')).toBe('Calling…');
    expect(words('connecting', { slow: true })).toBe('Still connecting…');
    expect(words('active')).toBe('On call');
    expect(words('active', { group: true, count: 6 })).toBe('6 in call');
    expect(words('incoming', { video: true })).toBe('Incoming video call');
  });

  it('puts your own mute before theirs', () => {
    expect(mutedNote(true, 'Ana')).toBe('You’re muted');
    expect(mutedNote(false, 'Ana')).toBe('Ana is muted');
    expect(mutedNote(false, null)).toBeNull();
  });

  it('announces each change once, and recovery as recovery', () => {
    expect(phaseAnnouncement('ringing', null, 'Ana')).toBe('Calling Ana');
    expect(phaseAnnouncement('active', 'connecting', 'Ana')).toBe('Connected');
    expect(phaseAnnouncement('active', 'reconnecting', 'Ana')).toBe('Reconnected');
    expect(phaseAnnouncement('active', 'active', 'Ana')).toBeNull();
  });
});

describe('the group stack', () => {
  it('draws three faces and folds the rest into +N, the front face first', () => {
    const people: CallParticipant[] = [2n, 3n, 4n, 5n, 6n].map((cid: bigint) => person(cid));
    const { faces, overflow } = stackFaces(people, 5n);
    expect(faces.map((p: CallParticipant) => p.cid)).toEqual([5n, 2n, 3n]);
    expect(overflow).toBe(2);
  });

  it('lets a new speaker take the front only after the current face has held it', () => {
    const present: bigint[] = [2n, 3n];
    const first: FrontPick = nextFront({ cid: null, since: 0 }, [2n], present, 0);
    expect(first.cid).toBe(2n);
    expect(nextFront(first, [3n], present, SPEAKER_HOLD_MS - 1).cid).toBe(2n);
    expect(nextFront(first, [3n], present, SPEAKER_HOLD_MS).cid).toBe(3n);
  });

  it('keeps a face at the front while it is still speaking', () => {
    expect(nextFront({ cid: 2n, since: 0 }, [2n, 3n], [2n, 3n], 10 * SPEAKER_HOLD_MS).cid).toBe(2n);
  });

  it('drops a front face who left', () => {
    expect(nextFront({ cid: 2n, since: 0 }, [], [3n], 0).cid).toBeNull();
  });
});
