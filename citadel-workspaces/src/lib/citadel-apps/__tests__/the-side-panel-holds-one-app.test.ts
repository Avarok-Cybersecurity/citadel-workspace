/**
 * Which apps a place puts in its side panel and top bar, and which one the panel holds: the
 * installer's choice decides each surface; the panel holds what a top-bar button opened, else the
 * first side-panel app not closed this visit.
 */
import { describe, expect, it } from 'vitest';
import type { AppInstall, AppManifest, AppSurface } from 'citadel-workspace-client-ts';
import { onSurface, panelApp, panelReducer, PANEL_START, type PanelState, type PlacedApp } from '../place-surfaces';

const app = (id: string, surfaces: AppSurface[], installId: string = `i-${id}`): PlacedApp =>
  ({ install: { id: installId, app_id: id } as AppInstall, manifest: { id, name: id, surfaces } as AppManifest });

const NOTES: PlacedApp = app('notes', ['side_panel', 'top_bar']);
const TIMER: PlacedApp = app('timer', ['top_bar']);
const POLL: PlacedApp = app('poll', ['side_panel', 'node_tab']);

describe('the side panel and the top bar', () => {
  it('take the apps keeping the surface on, one per app', () => {
    const chosen: Map<string, AppSurface[]> = new Map<string, AppSurface[]>([['i-poll', ['node_tab']]]);
    expect(onSurface([NOTES, TIMER, POLL, app('notes', ['side_panel'], 'again')], chosen, 'side_panel').map((a) => a.install.id)).toEqual(['i-notes']);
    expect(onSurface([NOTES, TIMER, POLL], chosen, 'top_bar').map((a) => a.manifest.id)).toEqual(['notes', 'timer']);
  });

  it('holds the first side-panel app, then what the top bar opened; a closed app until it is opened again', () => {
    const panel: PlacedApp[] = [NOTES, POLL];
    expect(panelApp(PANEL_START, panel, [TIMER])?.manifest.id).toBe('notes');
    const opened: PanelState = panelReducer(PANEL_START, { kind: 'open', appId: 'timer' });
    expect(panelApp(opened, panel, [TIMER])?.manifest.id).toBe('timer');
    const closed: PanelState = panelReducer(panelReducer(PANEL_START, { kind: 'close', appId: 'notes' }), { kind: 'close', appId: 'poll' });
    expect(panelApp(closed, panel, [TIMER])).toBeNull();
    expect(panelApp(panelReducer(closed, { kind: 'open', appId: 'poll' }), panel, [TIMER])?.manifest.id).toBe('poll');
  });

  it('collapses and expands without changing what it holds', () => {
    const collapsed: PanelState = panelReducer(PANEL_START, { kind: 'collapse' });
    expect([collapsed.collapsed, panelApp(collapsed, [NOTES], [])?.manifest.id]).toEqual([true, 'notes']);
    expect(panelReducer(collapsed, { kind: 'expand' }).collapsed).toBe(false);
  });
});
