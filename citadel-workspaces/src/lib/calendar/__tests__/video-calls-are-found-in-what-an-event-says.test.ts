/**
 * The popover's join buttons (video-links.ts, event-facts.ts): a meeting link of a known service,
 * in the place or the description, becomes one button per link, named by its service; anything
 * else, including a look-alike host or a link that is not https, is left as text.
 */
import { describe, expect, it } from 'vitest';
import { eventFacts, type EventFacts } from '../event-facts';
import { entryKey, type CalendarEntry } from '../store';
import { videoLinksIn, videoServiceOf, type VideoLink } from '../video-links';
import { event } from './event-fixture';
import { inherited } from './placement-fixture';

describe('video calls in an event', () => {
  it('names each known service by its link', () => {
    expect(videoServiceOf('https://us02web.zoom.us/j/81234567890?pwd=abc')).toBe('Zoom');
    expect(videoServiceOf('https://meet.google.com/abc-defg-hij')).toBe('Google Meet');
    expect(videoServiceOf('https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0')).toBe('Microsoft Teams');
    expect(videoServiceOf('https://acme.webex.com/meet/amy')).toBe('Webex');
    expect(videoServiceOf('https://meet.jit.si/OurStandup')).toBe('Jitsi Meet');
  });

  it('refuses look-alikes, plain http, credentials in the link and non-meeting pages', () => {
    expect(videoServiceOf('https://zoom.us.evil.example/j/123')).toBeNull();
    expect(videoServiceOf('http://zoom.us/j/81234567890')).toBeNull();
    expect(videoServiceOf('https://user:pw@zoom.us/j/81234567890')).toBeNull();
    expect(videoServiceOf('https://zoom.us/pricing')).toBeNull();
    expect(videoServiceOf('https://meet.google.com/')).toBeNull();
    expect(videoServiceOf('javascript:alert(1)')).toBeNull();
  });

  it('finds links inside prose, drops trailing punctuation and lists each once', () => {
    const found: VideoLink[] = videoLinksIn(['Join at https://meet.google.com/abc-defg-hij.', null, '(https://meet.google.com/abc-defg-hij) or https://zoom.us/j/123456789, thanks']);
    expect(found).toEqual([
      { service: 'Google Meet', url: 'https://meet.google.com/abc-defg-hij' },
      { service: 'Zoom', url: 'https://zoom.us/j/123456789' },
    ]);
  });

  it('reads the place and the description of an event, not of an in-app call', () => {
    const entry: CalendarEntry = { key: entryKey('node', 'n1', null, 'cal/event/x'), source: 'node', event: event({
      location: { text: { text: 'https://zoom.us/j/111222333' } }, body: 'Backup: https://meet.google.com/abc-defg-hij', hosts: ['alice'],
      invitees: [{ member: { username: 'bob' } }, { member: { username: 'alice' } }],
    }) };
    const facts: EventFacts = eventFacts(entry);
    expect(facts.video.map((v) => v.service)).toEqual(['Zoom', 'Google Meet']);
    expect(facts.attendees).toEqual(['alice', 'bob']);
    expect(facts.place).toBe('https://zoom.us/j/111222333');
    expect(eventFacts({ ...entry, event: { ...entry.event, location: 'in_app', body: null } } as CalendarEntry)).toEqual({ place: 'A call in the workspace', description: null, attendees: ['alice', 'bob'], video: [] });
  });

  it('says only the kind of place for an event inherited from above, never its text', () => {
    const facts: EventFacts = eventFacts(inherited);
    expect(facts.description).toBeNull();
    expect(facts.video).toEqual([]);
    expect(eventFacts(undefined)).toEqual({ place: null, description: null, attendees: [], video: [] });
  });
});
