/**
 * What an unknown address says next (unknown-route-state.ts). Once it loads a newer build, whatever is
 * learnt before the page is gone changes nothing: the reload cancels what was still loading, and in
 * WebKit that came back as a deploy notice, on which the page called itself a 404 until it was replaced.
 */
import { describe, expect, it } from 'vitest';
import { nextRoute, type RouteNews } from '../unknown-route-state';

describe('an unknown address', () => {
  it.each<RouteNews>(['asking', 'missing', 'unknown', 'held', 'loading'])('that loads a newer build says so still after "%s"', (news: RouteNews) => {
    expect(nextRoute('loading', news)).toBe('loading');
  });

  it('is not called a 404 once the newer build could not be loaded', () => {
    expect(nextRoute('loading', 'load-failed')).toBe('behind');
  });

  it('otherwise says what was learnt last', () => {
    expect(nextRoute('asking', 'missing')).toBe('missing');
    expect(nextRoute('unknown', 'asking')).toBe('asking');
    expect(nextRoute('held', 'loading')).toBe('loading');
  });
});
