/**
 * Asks to install as people read them: where a member may ask from a space, how an ask's state
 * reads, and the note limit, which is the kernel's own constant read from its source.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { askableScopes, askPlace, askStateLine, ASK_NOTE_CHARS } from '../ask-model';

describe('asks to install', () => {
  it('offers the space, the space and below, the workspace and oneself, as the app supports them', () => {
    expect(askableScopes(['self', 'workspace', 'node', 'node_tree', 'users', 'peer_chat'], 'alice', 'n-1'))
      .toEqual([{ Node: 'n-1' }, { NodeTree: 'n-1' }, 'Workspace', { SelfOnly: 'alice' }]);
    expect(askableScopes(['node', 'workspace'], 'alice', null)).toEqual(['Workspace']);
  });

  it('reads an ask’s state and place', () => {
    expect(askStateLine('Open')).toBe('Waiting for an answer');
    expect(askStateLine({ Approved: { by: 'carol', at_ms: 1n, install_id: 'i' } })).toBe('Approved by carol');
    expect(askStateLine({ Declined: { by: 'dave', at_ms: 1n } })).toBe('Declined by dave');
    expect(askPlace({ NodeTree: 'n' })).toBe('a space and the spaces in it');
  });

  it('limits a note to the kernel’s MAX_ASK_NOTE_CHARS', () => {
    const rust: string = readFileSync(resolve(__dirname, '../../../../../citadel-workspace-types/src/apps_social.rs'), 'utf8');
    const found: RegExpMatchArray | null = rust.match(/pub const MAX_ASK_NOTE_CHARS: usize = ([\d_]+);/);
    expect(found).not.toBeNull();
    expect(ASK_NOTE_CHARS).toBe(Number((found as RegExpMatchArray)[1].replace(/_/g, '')));
  });
});
