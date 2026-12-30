/**
 * Each reason an app does not reach a person is told apart (zone-state.ts): a request with no
 * answer, or an unreadable one, is `failed` (try again), not "not available"; and an app that is
 * installed in the workspace, but by no install that reaches this person here, says so. Pure.
 */
import { describe, expect, it } from 'vitest';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { zoneView, type ZoneFacts, type ZoneProps } from '../zone-state';
import { listedApps, type ListedApp } from '@/lib/citadel-apps/listing-model';
import { installOf, listingOf } from '@/test/app-manifests';

const KANBAN: ListedApp = listedApps([listingOf({ id: 'com.acme.kanban', name: 'Kanban', version: '1.4.0', surfaces: ['node_tab'] })])[0];
const PROPS: ZoneProps = { app: 'com.acme.kanban', zone: 'tab', height: 0, floor: null };
const facts = (f: Partial<ZoneFacts>): ZoneFacts => ({
  listing: KANBAN, installs: [], me: 'alice', nodeId: 'n-2', ancestors: ['n-1'], disabledForMe: new Set(), peerForMe: new Map(), mayInstall: 'yes', ...f,
});

describe('why an app does not reach you', () => {
  it('no answer is a failure to load, not "not available" (control: a refusal is not available)', () => {
    expect(zoneView(PROPS, facts({ listing: 'failed' }), 'tab')).toEqual({ kind: 'failed' });
    expect(zoneView(PROPS, facts({ installs: 'failed' }), 'tab')).toEqual({ kind: 'failed' });
    expect(zoneView(PROPS, facts({ listing: 'unavailable' }), 'tab')).toEqual({ kind: 'not-available' });
  });

  it('installed for someone else only: elsewhere (control: installed for no one is not)', () => {
    const bobs: AppInstall = installOf('com.acme.kanban', { SelfOnly: 'bob' });
    expect(zoneView(PROPS, facts({ installs: [bobs] }), 'tab')).toEqual({ kind: 'install', name: 'Kanban', elsewhere: true });
    expect(zoneView(PROPS, facts({ installs: [bobs], mayInstall: 'no' }), 'tab')).toEqual({ kind: 'ask-admin', name: 'Kanban', elsewhere: true });
    expect(zoneView(PROPS, facts({ installs: [] }), 'tab')).toEqual({ kind: 'install', name: 'Kanban', elsewhere: false });
    expect(zoneView(PROPS, facts({ installs: [installOf('com.acme.other', 'Workspace')] }), 'tab')).toEqual({ kind: 'install', name: 'Kanban', elsewhere: false });
  });
});

describe('which install runs on a page', () => {
  const mine: AppInstall = { ...installOf('com.acme.kanban', { SelfOnly: 'alice' }), id: 'mine' };
  const pages: AppInstall = { ...installOf('com.acme.kanban', { NodeTree: 'n-1' }), id: 'the-pages' };
  const running = (installs: AppInstall[], f: Partial<ZoneFacts> = {}): string => {
    const view: ReturnType<typeof zoneView> = zoneView(PROPS, facts({ installs, ...f }), 'tab');
    return view.kind === 'ready' ? view.install.id : view.kind;
  };

  it('the one made for the page, in whichever order they are listed; my own is in my Scratchpad', () => {
    expect(running([mine, pages])).toBe('the-pages');
    expect(running([pages, mine])).toBe('the-pages');
  });

  it('my own where none was made for the page', () => {
    expect(running([mine])).toBe('mine');
  });

  it('never my own in place of the page\'s when that one is turned off for me', () => {
    expect(running([mine, pages], { disabledForMe: new Set(['the-pages']) })).toBe('disabled');
  });
});
