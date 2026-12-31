/**
 * "Create File" lists the products of the installed apps a person may use in a space, and no
 * others. Real manifests, read by the real rules; nothing stands in for anything.
 */
import { describe, expect, it } from 'vitest';
import type { AppInstall, FileOpens, InstallScope, ProductCreates } from 'citadel-workspace-client-ts';
import { installOf, listingOf, type ManifestChanges } from '@/test/app-manifests';
import { listedApps, type ListedApp } from '@/lib/citadel-apps/listing-model';
import type { InstalledApp } from '@/lib/citadel-apps/openers/installed-openers';
import { creatableFiles, type CreatableFile, type DesktopReach } from '../create-file';

const OPENS: FileOpens = { extensions: ['note', 'board'], surface: 'node_tab', max_bytes: 1024n };
const NOTE: ProductCreates = { name: 'Note', extension: 'note', file_name: 'Untitled note', surface: 'desktop_window' };
const BOARD: ProductCreates = { name: 'Board', extension: 'board', file_name: 'New board', surface: 'node_tab' };

const app = (id: string, changes: ManifestChanges, scope: InstallScope = 'Workspace', install: Partial<AppInstall> = {}): InstalledApp => {
  const [listed]: ListedApp[] = listedApps([listingOf({ id, surfaces: ['node_tab', 'desktop_window', 'side_panel'], opens: OPENS, ...changes })]);
  if (listed === undefined) throw new Error(`${id}'s listing does not read`);
  return { install: { ...installOf(id, scope), id: `${id}:${JSON.stringify(scope)}`, ...install }, app: listed };
};
const REACH: DesktopReach = { me: 'alice', nodeId: 'n1', ancestors: ['office'], disabledForMe: new Set(), chosen: new Map() };
const names = (installed: readonly InstalledApp[], reach: Partial<DesktopReach> = {}): string[] => creatableFiles(installed, { ...REACH, ...reach }).map((f: CreatableFile): string => `${f.appName}: ${f.name}`);

describe('"Create File" on a desktop', () => {
  it('lists each app\'s products in its own order, the apps by name, and none for an app that creates nothing', () => {
    const installed: InstalledApp[] = [app('com.acme.pad', { name: 'Pad', creates: [NOTE, BOARD] }), app('com.acme.quiet', { name: 'Quiet' }), app('com.acme.atlas', { name: 'Atlas', creates: [BOARD] })];
    expect(names(installed)).toEqual(['Atlas: Board', 'Pad: Note', 'Pad: Board']);
    expect(creatableFiles(installed, REACH)[1]).toEqual({ appId: 'com.acme.pad', appName: 'Pad', icon: installed[0].app.manifest.icon, name: 'Note', fileName: 'Untitled note.note', surface: 'desktop_window', widget: false });
  });

  it('leaves out an app that does not reach the person here, is not running, or that they turned off', () => {
    const creates: ProductCreates[] = [NOTE];
    const off: InstalledApp = app('com.acme.off', { name: 'Off', creates });
    const installed: InstalledApp[] = [
      app('com.acme.here', { name: 'Here', creates }, { Node: 'n1' }), app('com.acme.above', { name: 'Above', creates }, { NodeTree: 'office' }), app('com.acme.mine', { name: 'Mine', creates }, { SelfOnly: 'alice' }),
      app('com.acme.there', { name: 'There', creates }, { Node: 'n2' }), app('com.acme.bobs', { name: 'Bobs', creates }, { SelfOnly: 'bob' }), app('com.acme.chat', { name: 'Chat', creates }, { PeerChat: { members: ['alice', 'bob'] } }),
      app('com.acme.held', { name: 'Held', creates }, 'Workspace', { state: { Suspended: { reason: 'review' } } }), off,
    ];
    expect(names(installed, { disabledForMe: new Set([off.install.id]) })).toEqual(['Above: Note', 'Here: Note', 'Mine: Note']);
  });

  it('leaves out a product shown where no window can show it, or on a surface its installer turned off', () => {
    const pad: InstalledApp = app('com.acme.pad', { name: 'Pad', creates: [NOTE, BOARD, { ...NOTE, name: 'Side note', surface: 'side_panel' }] });
    expect(names([pad])).toEqual(['Pad: Note', 'Pad: Board']);
    expect(names([pad], { chosen: new Map([[pad.install.id, ['node_tab']]]) })).toEqual(['Pad: Board']);
  });

  it('lists a product once for an app installed twice, from whichever install can show it', () => {
    const everyone: InstalledApp = app('com.acme.pad', { name: 'Pad', creates: [NOTE] });
    const mine: InstalledApp = app('com.acme.pad', { name: 'Pad', creates: [NOTE] }, { SelfOnly: 'alice' });
    expect(names([everyone, mine])).toEqual(['Pad: Note']);
    expect(names([everyone, mine], { chosen: new Map([[everyone.install.id, ['side_panel']]]) })).toEqual(['Pad: Note']);
  });
});
