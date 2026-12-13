// @vitest-environment node
/** The menu-bar link's fragment: parsed strictly, taken out of the address, the rest kept. */
import { describe, expect, it } from 'vitest';
import { parseWtPart, takeWtFragment, takeWtLinkFromAddress, type AddressBar } from '../wt-fragment';

const H: string = '0123456789abcdef'.repeat(4);

describe('the #wt= part', () => {
  it('names a port and a 64-hex hash', () => {
    expect(parseWtPart(`wt=22345.${H}`)).toEqual({ port: 22345, hash: H });
    expect(parseWtPart(`wt=1.${H}`)).toEqual({ port: 1, hash: H });
    expect(parseWtPart(`wt=65535.${H}`)).toEqual({ port: 65535, hash: H });
  });

  it('is refused for anything else', () => {
    for (const bad of [`wt=0.${H}`, `wt=65536.${H}`, `wt=012.${H}`, `wt=22345.${H.toUpperCase()}`, `wt=22345.${H.slice(1)}`, `wt=22345.${H}0`, `wt=22345${H}`, `wt=.${H}`, `wt=22345.${H}&x`, `wt=-1.${H}`, `WT=22345.${H}`]) {
      expect(parseWtPart(bad), bad).toBeNull();
    }
  });
});

describe('taking it from the fragment', () => {
  it('leaves an address without one alone', () => {
    expect(takeWtFragment('')).toEqual({ link: null, rest: '', found: false });
    expect(takeWtFragment('#about')).toEqual({ link: null, rest: '#about', found: false });
  });

  it('takes it alone, or as one part of several, keeping the others in order', () => {
    expect(takeWtFragment(`#wt=22345.${H}`)).toEqual({ link: { port: 22345, hash: H }, rest: '', found: true });
    expect(takeWtFragment(`#about&wt=22345.${H}&x=1`)).toEqual({ link: { port: 22345, hash: H }, rest: '#about&x=1', found: true });
  });

  it('removes a malformed part without trusting it, and trusts neither of two', () => {
    expect(takeWtFragment('#wt=junk&about')).toEqual({ link: null, rest: '#about', found: true });
    expect(takeWtFragment(`#wt=1.${H}&wt=2.${H}`)).toEqual({ link: null, rest: '', found: true });
  });
});

describe('the address bar', () => {
  function bar(hash: string): AddressBar & { replaced: string[] } {
    const replaced: string[] = [];
    return { hash, pathname: '/agent', search: '?account=a', replace: (u: string): void => { replaced.push(u); }, replaced };
  }

  it('is rewritten without the part, so it reaches no history entry', () => {
    const b: ReturnType<typeof bar> = bar(`#about&wt=22345.${H}`);
    expect(takeWtLinkFromAddress(b)).toEqual({ port: 22345, hash: H });
    expect(b.replaced).toEqual(['/agent?account=a#about']);
    expect(b.replaced.join('')).not.toContain(H);
  });

  it('is rewritten for a malformed part too, and left alone without one', () => {
    const malformed: ReturnType<typeof bar> = bar('#wt=nope');
    expect(takeWtLinkFromAddress(malformed)).toBeNull();
    expect(malformed.replaced).toEqual(['/agent?account=a']);
    const none: ReturnType<typeof bar> = bar('#about');
    expect(takeWtLinkFromAddress(none)).toBeNull();
    expect(none.replaced).toEqual([]);
  });
});
