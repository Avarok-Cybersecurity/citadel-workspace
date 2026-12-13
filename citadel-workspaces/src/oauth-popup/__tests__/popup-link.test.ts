import { describe, expect, it } from 'vitest';
import { originOfTarget, PopupLinkError, readPopupLink, type PopupLink } from '../popup-link';
import { APP_ORIGIN, QUERY_SEARCH, REDIRECT, STATE, WEB_MESSAGE_SEARCH } from './consent-fixtures';

describe('the pop-up reads only where the answer goes from its own link', () => {
  it('reads a web_message link, keeping the query unchanged for the attempt', () => {
    const link: PopupLink = readPopupLink(WEB_MESSAGE_SEARCH);
    expect(link.query).toBe(WEB_MESSAGE_SEARCH.slice(1));
    expect(link.state).toBe(STATE);
    expect(link.target).toEqual({ mode: 'web_message', origin: APP_ORIGIN });
    expect(originOfTarget(link.target)).toBe(APP_ORIGIN);
  });

  it('reads a query link', () => {
    const link: PopupLink = readPopupLink(QUERY_SEARCH);
    expect(link.target).toEqual({ mode: 'query', redirectUri: REDIRECT });
    expect(originOfTarget(link.target)).toBe(APP_ORIGIN);
  });

  const refused: ReadonlyArray<[string, string]> = [
    ['no query at all', ''],
    ['no state', WEB_MESSAGE_SEARCH.replace(`&state=${STATE}`, '')],
    ['a short state', WEB_MESSAGE_SEARCH.replace(STATE, 'short')],
    ['a state twice', `${WEB_MESSAGE_SEARCH}&state=${STATE}`],
    ['an origin twice', `${WEB_MESSAGE_SEARCH}&origin=${encodeURIComponent(APP_ORIGIN)}`],
    ['both origin and redirect_uri', `${WEB_MESSAGE_SEARCH}&redirect_uri=${encodeURIComponent(REDIRECT)}`],
    ['web_message without origin', WEB_MESSAGE_SEARCH.replace(/&origin=[^&]*/, '')],
    ['an http origin', WEB_MESSAGE_SEARCH.replace(encodeURIComponent(APP_ORIGIN), encodeURIComponent('http://notes.example'))],
    ['an origin with a path', WEB_MESSAGE_SEARCH.replace(encodeURIComponent(APP_ORIGIN), encodeURIComponent('https://notes.example/x'))],
    ['a redirect with a fragment', QUERY_SEARCH.replace(encodeURIComponent(REDIRECT), encodeURIComponent(`${REDIRECT}#x`))],
    ['an unknown response_mode', WEB_MESSAGE_SEARCH.replace('web_message', 'fragment')],
  ];
  it.each(refused)('refuses %s', (_name: string, search: string) => {
    expect(() => readPopupLink(search)).toThrow(PopupLinkError);
  });
});
