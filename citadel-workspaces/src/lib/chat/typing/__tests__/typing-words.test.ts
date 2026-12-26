import { describe, it, expect } from 'vitest';
import type { Typist } from '@/lib/chat/transport/chat-transport';
import { nextTypingAnnouncement, startedTyping, typingSentence, typistsLabel } from '../typing-words';

const ada: Typist = { username: 'ada', name: 'Ada Lovelace' };
const bob: Typist = { username: 'bob', name: 'Bob Byte' };
const cy: Typist = { username: 'cy', name: 'Cy Young' };

describe('the typing sentence', () => {
  it('names one or two, and counts more', () => {
    expect(typingSentence([])).toBeNull();
    expect(typingSentence(['Ada'])).toBe('Ada is typing…');
    expect(typingSentence(['Ada', 'Bob'])).toBe('Ada and Bob are typing…');
    expect(typingSentence(['Ada', 'Bob', 'Cy'])).toBe('3 people are typing…');
  });
});

describe('the label beside the bubble in a group', () => {
  it('names one, two, then the first and how many others', () => {
    expect(typistsLabel([])).toBeNull();
    expect(typistsLabel([ada])).toBe('Ada Lovelace');
    expect(typistsLabel([ada, bob])).toBe('Ada Lovelace and Bob Byte');
    expect(typistsLabel([ada, bob, cy])).toBe('Ada Lovelace and 2 others');
  });
});

describe('who started typing', () => {
  it('is whoever is typing now and was not, matched by username', () => {
    expect(startedTyping([], [ada])).toEqual([ada]);
    expect(startedTyping([ada], [ada, bob])).toEqual([bob]);
    expect(startedTyping([ada], [{ username: 'ada', name: 'Ada L.' }])).toEqual([]);
  });
});

describe('the announcement', () => {
  it('speaks when someone starts', () => {
    expect(nextTypingAnnouncement([], [ada], '')).toBe('Ada Lovelace is typing…');
  });

  it('stays the same text while they keep typing, so a keystroke re-announces nothing', () => {
    const first: string = nextTypingAnnouncement([], [ada], '');
    // A fresh list with the same person in it: each typing notice the peer sends.
    expect(nextTypingAnnouncement([ada], [{ ...ada }], first)).toBe(first);
    expect(nextTypingAnnouncement([ada], [ada], first)).toBe(first);
  });

  it('names only the newcomer when a second person starts', () => {
    expect(nextTypingAnnouncement([ada], [ada, bob], 'Ada Lovelace is typing…')).toBe('Bob Byte is typing…');
  });

  it('empties when nobody types, so the next start is heard again in the same words', () => {
    expect(nextTypingAnnouncement([ada], [], 'Ada Lovelace is typing…')).toBe('');
    expect(nextTypingAnnouncement([], [ada], '')).toBe('Ada Lovelace is typing…');
  });

  it('keeps the text when someone stops while another still types', () => {
    expect(nextTypingAnnouncement([ada, bob], [bob], 'Bob Byte is typing…')).toBe('Bob Byte is typing…');
  });
});
