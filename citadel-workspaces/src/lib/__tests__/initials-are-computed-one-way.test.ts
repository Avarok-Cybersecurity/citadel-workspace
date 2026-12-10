/**
 * The same name gave different initials on different surfaces: the member list
 * and workspace badge took first and last words, call tiles and notifications
 * the first two, and a blank name was "?" in one and "??" in the other.
 */
import { describe, it, expect } from 'vitest';
import { initialsOf } from '../initials';
import { getInitials } from '@/components/chat/shared/formatters';
import { getUserInitials, getWorkspaceInitials } from '../workspace-metadata-service';

describe('initials', () => {
  it('take the first and last words', () => {
    expect(initialsOf('Ada Byron Lovelace')).toBe('AL');
    expect(initialsOf('  ada   lovelace ')).toBe('AL');
  });

  it('take one letter from one word, and a mark from nothing', () => {
    expect(initialsOf('ada')).toBe('A');
    expect(initialsOf('')).toBe('?');
    expect(initialsOf('   ')).toBe('?');
  });

  // "Thomas Braun (Mobile)" drew "T(" on his avatar.
  it('leave a bracketed suffix out', () => {
    for (const name of ['Thomas Braun (Mobile)', 'Thomas Braun [Mobile]', 'Thomas (Work) Braun', 'Thomas Braun (Mobile (old))', 'Thomas Braun (Mob', '(Mobile) Thomas Braun', 'Thomas Braun（携帯）']) {
      expect(initialsOf(name), name).toBe('TB');
    }
    expect(initialsOf('Thomas (Mobile)')).toBe('T');
  });

  it('use what is in the brackets when there is nothing else', () => {
    expect(initialsOf('(Mobile)')).toBe('M');
  });

  it('are letters, whatever else the name holds', () => {
    expect(initialsOf('Ada Lovelace 🚀')).toBe('AL');
    expect(initialsOf('🚀 ada')).toBe('A');
    expect(initialsOf('"Ada" -Lovelace')).toBe('AL');
    expect(initialsOf('🚀')).toBe('?');
    expect(initialsOf('---')).toBe('?');
  });

  it('use a digit when the name has no letter', () => {
    expect(initialsOf('2026')).toBe('2');
    expect(initialsOf('Team 42')).toBe('T');
  });

  it('take whole letters from any script', () => {
    expect(initialsOf('Мария Иванова')).toBe('МИ');
    expect(initialsOf('田中 太郎')).toBe('田太');
    expect(initialsOf('محمد علي')).toBe('مع');
    expect(initialsOf('e\u0301milie zola')).toBe('\u00c9Z');
    // Outside the BMP: charAt(0) would give half of the letter.
    expect(initialsOf('\u{10428}x')).toBe('\u{10400}');
  });

  it('are the same on every surface', () => {
    for (const name of ['Ada Byron Lovelace', 'ada', '', 'Grace  Hopper', 'Thomas Braun (Mobile)']) {
      expect(getInitials(name)).toBe(initialsOf(name));
      expect(getUserInitials(name)).toBe(initialsOf(name));
      expect(getWorkspaceInitials(name)).toBe(initialsOf(name));
    }
  });
});
