/**
 * The unasked update (auto-take.ts): only for an offer marked `auto`, only when a reload costs
 * nothing, and once per build, so a page that comes back as the same build cannot loop. Pure but
 * for an in-memory storage.
 */
import { describe, expect, it } from 'vitest';
import { AUTO_TAKEN_KEY, takeUnasked, type AutoTakeIO } from '../auto-take';
import type { HandoffStorage } from '@/lib/chat/draft-handoff';
import type { UpdateSurface } from '../update-surface';

type Stored = HandoffStorage & { map: Map<string, string> };

function storage(): Stored {
  const map: Map<string, string> = new Map<string, string>();
  return { map, getItem: (k: string): string | null => map.get(k) ?? null, setItem: (k: string, v: string): void => { map.set(k, v); }, removeItem: (k: string): void => { map.delete(k); } };
}
const AUTO: UpdateSurface = { kind: 'offer', page: 'stale', agent: null, required: true, auto: true };
const io = (over: Partial<AutoTakeIO>): AutoTakeIO => ({ surface: AUTO, reloadIsSafe: true, runningSeq: 7, storage: storage(), ...over });

describe('an update taken without a press', () => {
  it('is taken for an auto offer when a reload costs nothing', () => {
    expect(takeUnasked(io({}))).toBe(true);
  });

  it('is not taken for an ordinary offer, or anything else', () => {
    expect(takeUnasked(io({ surface: { ...AUTO, auto: false } }))).toBe(false);
    expect(takeUnasked(io({ surface: { kind: 'none' } }))).toBe(false);
    expect(takeUnasked(io({ surface: { kind: 'running' } }))).toBe(false);
  });

  it('waits while a call, an upload or an unsaved edit holds the reload', () => {
    const s: Stored = storage();
    expect(takeUnasked(io({ reloadIsSafe: false, storage: s }))).toBe(false);
    expect(s.map.has(AUTO_TAKEN_KEY)).toBe(false);
    expect(takeUnasked(io({ storage: s }))).toBe(true);
  });

  it('is taken once per build: the same build coming back asks instead', () => {
    const s: Stored = storage();
    expect(takeUnasked(io({ storage: s }))).toBe(true);
    expect(takeUnasked(io({ storage: s }))).toBe(false);
    expect(takeUnasked(io({ storage: s, runningSeq: 8 }))).toBe(true);
  });

  it('is not taken where the reload cannot be remembered', () => {
    expect(takeUnasked(io({ storage: null }))).toBe(false);
    const refusing: HandoffStorage = { getItem: (): string | null => null, setItem: (): void => { throw new Error('quota'); }, removeItem: (): void => undefined };
    expect(takeUnasked(io({ storage: refusing }))).toBe(false);
  });
});
