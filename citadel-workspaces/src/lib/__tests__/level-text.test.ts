import { describe, it, expect } from 'vitest';
import { midSentence, withArticle } from '../level-text';

describe('a level name inside a sentence', () => {
  it('is lower case, and keeps the initials an admin typed', () => {
    expect(midSentence('Space')).toBe('space');
    expect(midSentence('Meeting Place')).toBe('meeting place');
    expect(midSentence('HR Desk')).toBe('HR desk');
    expect(midSentence('R&D')).toBe('R&D');
    expect(midSentence('Équipe')).toBe('équipe');
  });

  it('takes the article it is read with', () => {
    expect(withArticle('space')).toBe('a space');
    expect(withArticle('area')).toBe('an area');
    expect(withArticle('HR desk')).toBe('an HR desk');
    expect(withArticle('unit')).toBe('a unit');
    expect(withArticle('hour')).toBe('an hour');
    expect(withArticle('team')).toBe('a team');
  });
});
