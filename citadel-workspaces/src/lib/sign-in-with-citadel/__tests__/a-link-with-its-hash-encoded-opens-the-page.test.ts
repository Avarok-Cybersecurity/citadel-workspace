/** A terminal that encodes `#` hands the browser `/s%23<request>`: the address is put right before the router reads it. */
import { describe, expect, it } from 'vitest';
import { captureBootLinks } from '@/lib/boot-links';

function opened(pathname: string, search: string = '', hash: string = ''): string[] {
  const seen: string[] = [];
  captureBootLinks({ pathname, search, hash }, null, (url: string): void => { seen.push(url); });
  return seen;
}

describe('a sign-in link whose hash was encoded', () => {
  it('opens /s with the rest as its hash', () => {
    expect(opened('/s%23Zm9v_-A.build-box')).toEqual(['/s#Zm9v_-A.build-box']);
  });

  it.each([['/s', '', '#Zm9v'], ['/s%23', '', ''], ['/sales%23x', '', ''], ['/settings/s%23x', '', '']])('leaves %s%s%s alone', (path: string, search: string, hash: string) => {
    expect(opened(path, search, hash)).toEqual([]);
  });
});
