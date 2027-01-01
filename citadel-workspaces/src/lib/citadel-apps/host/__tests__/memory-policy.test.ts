/** How much memory an app may have by device, and what its installer is told. */
import { describe, expect, it } from 'vitest';
import { HOST_CEILINGS, STANDARD_HOST_POLICY } from '../limits';
import { memoryMaxPagesOn, memoryNote, type DeviceFacts } from '../memory-policy';

const device = (over: Partial<DeviceFacts>): DeviceFacts => ({ touch: false, shortSidePx: 1080, memoryGib: null, ...over });

describe('the most memory an app may have here', () => {
  it.each([
    ['a computer', device({}), 4096],
    ['a computer that says it has 8 GiB', device({ memoryGib: 8 }), 4096],
    ['a tablet', device({ touch: true, shortSidePx: 820 }), 4096],
    ['a phone', device({ touch: true, shortSidePx: 390 }), 2048],
    ['a phone that says it has 8 GiB', device({ touch: true, shortSidePx: 412, memoryGib: 8 }), 2048],
    ['a small computer', device({ memoryGib: 4 }), 2048],
    ['a small window does not make a phone', device({ shortSidePx: 390 }), 4096],
  ] as const)('%s', (_name, facts, pages) => { expect(memoryMaxPagesOn(facts)).toBe(pages); });

  it('control: the hard maximum is 256 MiB', () => { expect(HOST_CEILINGS.memoryMaxPages * 65_536).toBe(256 * 1024 * 1024); });
});

describe('what the install screen says of memory', () => {
  it('says nothing of an app that asks for what every app may have', () => {
    expect(memoryNote(1)).toBeNull();
    expect(memoryNote(STANDARD_HOST_POLICY.memoryMaxPages)).toBeNull();
  });

  it('says how much more, and what a phone gives of it', () => {
    expect(memoryNote(2048)).toBe('It may use up to 128 MB of memory while it is open. Most apps may use 64 MB.');
    expect(memoryNote(4096)).toBe('It may use up to 256 MB of memory while it is open (128 MB on a phone). Most apps may use 64 MB.');
  });
});
