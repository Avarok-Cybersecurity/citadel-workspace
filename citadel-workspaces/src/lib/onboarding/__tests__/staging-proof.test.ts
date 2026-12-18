// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { stagingProofToken } from '../staging-proof';

// Made-up passwords; the vectors were computed independently with Python's hashlib.sha3_256.
const ZERO_SALT: string = '00'.repeat(32);
const COUNTING_SALT: string = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';

describe('the staging password proof', () => {
  it('is SHA3-256 of the password then the salt, as lowercase hex', () => {
    expect(stagingProofToken('correct horse', ZERO_SALT)).toBe('a063f738eaf0da97d520ce92e18c23c0b64c8539e1493d597422ff7f8e9ab11c');
  });
  it('hashes the password as UTF-8, and the salt as its bytes, not its text', () => {
    expect(stagingProofToken('pässwörd', COUNTING_SALT)).toBe('da9ae173ed90ca373e9711dc8e3a5954cf8ec694934e3f8723855d85b4d80f56');
  });
  it('differs for another password or another salt', () => {
    const token: string = stagingProofToken('correct horse', ZERO_SALT);
    expect(stagingProofToken('correct horsf', ZERO_SALT)).not.toBe(token);
    expect(stagingProofToken('correct horse', COUNTING_SALT)).not.toBe(token);
  });
  it('refuses an empty password and a salt that is not 32 bytes of lowercase hex', () => {
    expect(() => stagingProofToken('', ZERO_SALT)).toThrow(/empty/);
    for (const salt of ['', '00', ZERO_SALT.toUpperCase().replace(/0/g, 'A'), `${ZERO_SALT}00`]) {
      expect(() => stagingProofToken('x', salt), salt).toThrow(/salt/);
    }
  });
});
