/**
 * Where each surface is drawn (`AppSurface::drawn_at` in apps_surfaces.rs): the manifest rules
 * check every declared surface against the scopes, and the install step offers those drawn at the
 * chosen one (surfaces.ts). Kept free of imports, as the catalogue check loads the rules alone.
 */
import type { AppSurface, ScopeKind } from 'citadel-workspace-client-ts';

const NODE_REACHING: readonly ScopeKind[] = ['workspace', 'node', 'node_tree'];
const CONVERSATIONS: readonly ScopeKind[] = ['self', 'group_chat', 'peer_chat'];

/** `AppSurface::drawn_at`: whether an install of `kind` puts the app where `surface` is drawn. */
export function drawnAt(surface: AppSurface, kind: ScopeKind): boolean {
  switch (surface) {
    case 'canvas_pane': case 'md_zone': return true;
    case 'node_page': return NODE_REACHING.includes(kind);
    case 'node_tab': case 'side_panel': case 'top_bar': return NODE_REACHING.includes(kind) || CONVERSATIONS.includes(kind);
    case 'chat_card': return CONVERSATIONS.includes(kind);
    case 'desktop_window': return kind !== 'group_chat' && kind !== 'peer_chat';
  }
}
