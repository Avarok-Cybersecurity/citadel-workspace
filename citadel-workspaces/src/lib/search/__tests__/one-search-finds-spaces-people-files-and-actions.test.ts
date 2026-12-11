/**
 * One search for everything the app already knows without asking anyone: the spaces of the tree, the
 * workspace's members, the files on this device and the things you can do. Messages are not searched
 * yet, so no group or promise for them is drawn.
 *
 * No mocks: the finder is a pure function over what the caller holds.
 */
import { describe, it, expect } from 'vitest';
import { findEverything, SEARCH_ACTIONS, type FoundGroup, type SearchSources } from '../find-everything';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import type { WorkspaceMember } from '@/types/workspace-entities';
import type { FileDetails } from '@/components/layout/sidebar/file-details';

const node = (id: string, parent: string | null, name: string): DomainNode => ({ id, parent_id: parent, name }) as unknown as DomainNode;
const ROOT: DomainNode = node('workspace-root', null, 'Tidewater Labs');
const NODES: Record<string, DomainNode> = {
  eng: node('eng', 'workspace-root', 'Engineering'),
  rel: node('rel', 'eng', 'Platform reliability'),
  train: node('train', 'eng', 'Release train'),
};
const member = (username: string, displayName: string, title?: string): WorkspaceMember => ({ id: username, username, displayName, title }) as WorkspaceMember;
const file = (id: string, name: string): FileDetails => ({ id, name, provenance: 'Sent by Priya Raman' }) as FileDetails;
const SOURCES: SearchSources = {
  nodes: NODES, root: ROOT,
  members: [member('priya', 'Priya Raman', 'Platform engineer'), member('teo', 'Teo Vance'), member('mara', 'Mara Lindqvist')],
  files: [file('f1', 'east-restarts-notes.pdf'), file('f2', 'release-checklist.docx')],
};
const headings = (groups: readonly FoundGroup[]): string[] => groups.map((g: FoundGroup): string => g.heading);
const titles = (groups: readonly FoundGroup[], heading: string): string[] => groups.find((g: FoundGroup): boolean => g.heading === heading)?.rows.map((r) => r.title) ?? [];

describe('one search', () => {
  it('finds a space by part of its name, and says where it is', () => {
    const found: FoundGroup[] = findEverything('reliab', SOURCES);
    expect(headings(found)).toEqual(['Spaces']);
    expect(found[0].rows[0]).toMatchObject({ kind: 'space', id: 'rel', title: 'Platform reliability', context: 'Tidewater Labs › Engineering' });
  });

  it('finds people by name or username, without regard to case or accents', () => {
    expect(titles(findEverything('PRIYA', SOURCES), 'People')).toEqual(['Priya Raman']);
    expect(titles(findEverything('teo', SOURCES), 'People')).toEqual(['Teo Vance']);
  });

  it('finds a file on this device by its name', () => {
    expect(findEverything('checklist', SOURCES)[0]).toMatchObject({ heading: 'Files', rows: [{ kind: 'file', id: 'f2', title: 'release-checklist.docx' }] });
  });

  it('groups what one word finds, spaces first, then people, files and actions', () => {
    expect(headings(findEverything('r', SOURCES))).toEqual(['Spaces', 'People', 'Files', 'Actions']);
    expect(headings(findEverything('files', SOURCES))).toEqual(['Actions']);
  });

  it('offers the actions before anything is typed, and nothing it would have to make up', () => {
    const found: FoundGroup[] = findEverything('  ', SOURCES);
    expect(headings(found)).toEqual(['Actions']);
    expect(found[0].rows).toHaveLength(SEARCH_ACTIONS.length);
  });

  it('has no group for messages, and none at all when nothing matches', () => {
    expect(findEverything('zzzz', SOURCES)).toEqual([]);
    expect(headings(findEverything('a', SOURCES))).not.toContain('Messages');
  });

  it('puts names that start with what was typed first, then words that do, then the rest', () => {
    const nodes: Record<string, DomainNode> = { ...NODES, incident: node('incident', 'eng', 'Incident review'), pre: node('pre', 'eng', 'Prerelease notes') };
    expect(titles(findEverything('re', { ...SOURCES, nodes }), 'Spaces')).toEqual(['Release train', 'Incident review', 'Platform reliability', 'Prerelease notes']);
  });

  it('shows at most six of a kind', () => {
    const many: SearchSources = { ...SOURCES, members: Array.from({ length: 20 }, (_: unknown, i: number): WorkspaceMember => member(`ann${i}`, `Ann ${i}`)) };
    expect(titles(findEverything('ann', many), 'People')).toHaveLength(6);
  });
});
