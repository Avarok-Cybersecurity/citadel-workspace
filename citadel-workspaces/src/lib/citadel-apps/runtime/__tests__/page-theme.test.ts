/** The colours an app is given are the page's own, as they stand when it asks, and only those it sets. */
import { afterEach, describe, expect, it } from 'vitest';
import { theme } from '../page-theme';

const root: CSSStyleDeclaration = document.documentElement.style;

describe('the page’s theme', () => {
  afterEach(() => { root.cssText = ''; });

  it('names each token the page sets, as a CSS colour; control: none set, none named', () => {
    expect(theme()).toEqual({});
    root.setProperty('--background', ' 240 10% 4% ');
    root.setProperty('--sidebar', '0 0% 50%');
    expect(theme()).toEqual({ background: 'hsl(240 10% 4%)' });
    root.setProperty('--background', '0 0% 100%');
    expect(theme().background).toBe('hsl(0 0% 100%)');
  });
});
