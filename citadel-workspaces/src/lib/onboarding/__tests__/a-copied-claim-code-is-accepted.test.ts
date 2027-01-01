import { describe, expect, it } from 'vitest';
import { claimCodeGroups, presentedClaimCode } from '../claim-code';

const CODE: string = '0123abcd'.repeat(8);

describe('a claim code handed back', () => {
  it('is the issued one, however it was spaced on the way', () => {
    expect(presentedClaimCode(claimCodeGroups(CODE).join(' '))).toBe(CODE);
    expect(presentedClaimCode(`  ${CODE.slice(0, 32)}\n${CODE.slice(32)}\u00a0`)).toBe(CODE);
  });

  it('leaves a master password alone, spaces and all', () => {
    for (const password of ['correct horse battery staple', ' padded ', `${CODE} x`, `${'a b '.repeat(20)}!`]) expect(presentedClaimCode(password)).toBe(password);
  });
});

describe('a claim code shown', () => {
  it('is in eights, and anything else is whole', () => {
    expect(claimCodeGroups(CODE)).toEqual(Array(8).fill('0123abcd'));
    expect(claimCodeGroups('CLAIM-7Q2')).toEqual(['CLAIM-7Q2']);
  });
});
