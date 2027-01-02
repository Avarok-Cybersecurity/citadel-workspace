/**
 * Where an app appears, as surfaces.ts decides it: the same places per scope as the kernel's
 * `AppSurface::drawn_at`, the surfaces offered at an install's scope, the ones on after a choice,
 * and what the app page says.
 */
import { describe, expect, it } from 'vitest';
import type { AppSurface, ScopeKind } from 'citadel-workspace-client-ts';
import { appearsAs, drawnAt, drawnHere, surfacesOn, surfacesToSend, switchesAt } from '../surfaces';

const KINDS: ScopeKind[] = ['workspace', 'node', 'node_tree', 'users', 'self', 'group_chat', 'peer_chat'];
const at = (s: AppSurface): ScopeKind[] => KINDS.filter((k: ScopeKind) => drawnAt(s, k));

describe('where an app appears', () => {
  it('draws each surface where the kernel does', () => {
    expect(at('node_page')).toEqual(['workspace', 'node', 'node_tree']);
    for (const s of ['node_tab', 'side_panel', 'top_bar'] as const) expect(at(s)).toEqual(['workspace', 'node', 'node_tree', 'self', 'group_chat', 'peer_chat']);
    expect(at('chat_card')).toEqual(['self', 'group_chat', 'peer_chat']);
    expect(at('desktop_window')).toEqual(['workspace', 'node', 'node_tree', 'users', 'self']);
  });

  it('finds the declared surfaces drawn at a scope, in the manifest order', () => {
    const declared: AppSurface[] = ['chat_card', 'node_page', 'node_tab'];
    expect(drawnHere(declared, { PeerChat: { members: ['a', 'b'] } })).toEqual(['chat_card', 'node_tab']);
    expect(drawnHere(declared, { Node: 'eng' })).toEqual(['node_page', 'node_tab']);
  });

  it('offers a switch only for a surface whose host honours it there, and none where only one is drawn', () => {
    expect(switchesAt(['node_tab', 'node_page', 'side_panel', 'top_bar'], { Node: 'eng' })).toEqual(['node_tab', 'side_panel', 'top_bar']);
    // A chat's header has no top-bar host, and cards in a chat have none yet.
    expect(switchesAt(['node_tab', 'top_bar', 'chat_card'], { PeerChat: { members: ['a', 'b'] } })).toEqual(['node_tab']);
    expect(switchesAt(['node_tab', 'node_page'], { SelfOnly: 'a' })).toEqual([]);
    expect(switchesAt(['side_panel', 'canvas_pane'], { Node: 'eng' })).toEqual(['side_panel']);
  });

  it('keeps every declared surface on without a choice, and drops one a new release no longer declares', () => {
    expect(surfacesOn(['node_tab', 'top_bar'], null)).toEqual(['node_tab', 'top_bar']);
    expect(surfacesOn(['node_tab'], ['top_bar', 'node_tab'])).toEqual(['node_tab']);
    expect(surfacesToSend(['node_tab', 'top_bar'], new Set<AppSurface>(['top_bar', 'node_tab']))).toBeNull();
    expect(surfacesToSend(['node_tab', 'top_bar'], new Set<AppSurface>(['top_bar']))).toEqual(['top_bar']);
  });

  it('says what it appears as, or that it shows nothing', () => {
    expect(appearsAs(['node_tab', 'side_panel'])).toBe('Appears as: a tab, a side panel');
    expect(appearsAs([])).toBe('Runs in the background, with nothing on screen');
  });
});
