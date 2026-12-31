/**
 * The ground of a scenario's desktop (scenarios-desktop.jsx): the real one (use-desk-ground.ts),
 * over a folder held in memory where the page has the person's storage, and a picture kept there
 * too. The app that creates files is a fixture with a real manifest, read by the real rules.
 */
import { useMemo, useState } from 'react';
import CASES from '../../../../apps/catalogue/fixtures/manifest-cases.json';
import { installOf } from '@/test/app-install-fixture';
import { useDeskGround } from '@/components/desktop/use-desk-ground';
import { useDeskPicture } from '@/components/desktop/use-desk-picture';
import { listedApps } from '@/lib/citadel-apps/listing-model';
import { creatableFiles } from '@/lib/desktop/create-file';
import { deviceDeskPictures } from '@/lib/desktop/desk-picture';

/** @typedef {import('@/lib/desktop/desk-files').FolderItem} FolderItem */
/** @typedef {{ items: FolderItem[], creates?: boolean, off?: string }} StageFiles */

const HOME = '/Desktop/Operations - Incident desk';
/** @param {string} name @param {'file' | 'folder'} [kind] @returns {FolderItem} */
export const inHome = (name, kind = 'file') => ({ name, kind, path: `${HOME}/${name}` });
/** @type {StageFiles} */
export const NO_FILES = { items: [] };

const MANIFEST = { ...CASES.base, id: 'com.acme.pad', name: 'Pad', surfaces: ['desktop_window', 'node_tab'], opens: { extensions: ['note', 'board'], surface: 'desktop_window', max_bytes: 1024 }, creates: [
  { name: 'Note', extension: 'note', file_name: 'Untitled note', surface: 'desktop_window' }, { name: 'Board', extension: 'board', file_name: 'New board', surface: 'desktop_window' },
] };
const PAD = listedApps([{ source: { Global: { catalogue_version: 1n } }, manifest_bytes: new TextEncoder().encode(JSON.stringify(MANIFEST)), signature: '0'.repeat(6618) }]).map((app) => ({ install: installOf('com.acme.pad', 'Workspace'), app }));
const CREATABLE = creatableFiles(PAD, { me: 'maya', nodeId: 'room', ancestors: ['ops', 'hw'], disabledForMe: new Set(), chosen: new Map() });
/** @type {never[]} */
const NONE = [];

function useFolder(/** @type {StageFiles} */ files) {
  const [items, setItems] = useState(files.items);
  return useMemo(() => {
    const names = new Set(items.map((i) => i.name));
    const copyName = (/** @type {string} */ name) => { const dot = name.lastIndexOf('.'); const at = dot > 0 ? dot : name.length; return `${name.slice(0, at)} (copy)${name.slice(at)}`; };
    return {
      at: { account: 7n, path: HOME }, storage: files.off === undefined ? /** @type {const} */ ({ kind: 'ready' }) : /** @type {const} */ ({ kind: 'off', why: files.off }), exists: true, items,
      make: async (/** @type {{ kind: 'file' | 'folder', name: string }} */ what) => setItems((all) => [...all, inHome(what.name, what.kind)]),
      rename: async (/** @type {FolderItem} */ item, /** @type {string} */ to) => { if (names.has(to)) throw new Error('taken'); setItems((all) => all.map((i) => (i.name === item.name ? inHome(to, i.kind) : i))); },
      duplicate: async (/** @type {FolderItem} */ item) => setItems((all) => [...all, inHome(copyName(item.name), item.kind)]),
      remove: async (/** @type {FolderItem} */ item) => setItems((all) => all.filter((i) => i.name !== item.name)),
      read: async () => new Uint8Array(0),
    };
  }, [items, files.off]);
}

/** Kept in the page: what is read from a chosen file is the real reader's. */
const PICTURES = (() => {
  /** @type {Map<string, Blob>} */
  const kept = new Map();
  return { load: async (/** @type {bigint} */ a, /** @type {string} */ n) => kept.get(`${a}${n}`) ?? null, save: async (/** @type {bigint} */ a, /** @type {string} */ n, /** @type {Blob} */ b) => { kept.set(`${a}${n}`, b); }, read: deviceDeskPictures.read };
})();

/**
 * @param {{ files: StageFiles, state: import('@/lib/desktop/window-types').DeskState, area: import('@/lib/desktop/window-types').Area | null, phone: boolean, backing: boolean,
 *   dispatch: (a: import('@/lib/desktop/window-types').DeskAction) => void, entries: import('@/components/desktop/desk-entries').DeskEntry[], onOpen: (e: import('@/components/desktop/desk-entries').DeskEntry) => void,
 *   onPlace: (p: string) => void, tabFor: (e: import('@/components/desktop/desk-entries').DeskEntry) => (() => void) | null }} stage
 */
export function useStageGround({ files, state, area, phone, dispatch, entries, onOpen, onPlace, tabFor, backing }) {
  const folder = useFolder(files);
  const [opened, setOpened] = useState('');
  const picture = useDeskPicture({ pictures: PICTURES, account: 7n, nodeId: 'room', wanted: backing || state.background?.id === 'picture' });
  const ground = useDeskGround({ id: 'room', desk: state, area, phone, dispatch, entries, folder, creatable: files.creates === true ? CREATABLE : NONE, picture: picture.url, onOpen, onPlace, tabFor, sharing: null, onFile: (item, appId) => setOpened(`${item.name}${appId === null ? '' : ` in ${appId}`}`) });
  return { ground, picture, opened };
}
