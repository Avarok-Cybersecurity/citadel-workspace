/**
 * A relay's ISO 3166-1 alpha-2 code becomes its flag (two regional indicator symbols) and its name,
 * and anything that is not such a code becomes neither: a relay is never given a flag it did not
 * declare.
 */
import { describe, expect, it } from 'vitest';
import { countryFlag, countryName } from '../country-flag';

describe('a country code', () => {
  it('is drawn as the regional indicator symbols of its two letters', () => {
    expect(countryFlag('US')).toBe('\u{1F1FA}\u{1F1F8}');
    expect(countryFlag('DE')).toBe('\u{1F1E9}\u{1F1EA}');
    // The two ends of the alphabet map onto the two ends of the indicator block.
    expect(countryFlag('AZ')).toBe('\u{1F1E6}\u{1F1FF}');
    expect([...(countryFlag('FR') ?? '')]).toHaveLength(2);
  });

  it('is named for a screen reader and a hover title', () => {
    expect(countryName('US')).toBe('United States');
    expect(countryName('DE')).toBe('Germany');
  });

  it('gives no flag and no name when there is no code, or the text is not one', () => {
    for (const code of [null, '', 'us', 'USA', 'U', 'U1', ' US', 'US ', '\u{1F1FA}\u{1F1F8}']) {
      expect(countryFlag(code), String(code)).toBeNull();
      expect(countryName(code), String(code)).toBeNull();
    }
  });

  it('names no country for a well-formed code that none has', () => {
    expect(countryName('QZ')).toBeNull();
  });
});
