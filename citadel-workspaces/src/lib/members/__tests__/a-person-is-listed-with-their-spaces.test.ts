/**
 * Beside each person in Members and roles are the spaces they were added to by name. A member of
 * the workspace reaches every space through it, so someone added to none reads "All"; the spaces
 * are named in the tree's own order, parents before the spaces inside them. Pure: no mocks.
 */
import { describe, it, expect } from 'vitest';
import { listedSpaces, spacesSummary } from '../listed-spaces';

const node = (id: string, parent: string, name: string, members: string[]): { id: string; parent_id: string; name: string; members: string[] } => ({ id, parent_id: parent, name, members });
const NODES: { rel: { id: string; parent_id: string; name: string; members: string[]; }; eng: { id: string; parent_id: string; name: string; members: string[]; }; design: { id: string; parent_id: string; name: string; members: string[]; }; train: { id: string; parent_id: string; name: string; members: string[]; }; } = {
  rel: node('rel', 'eng', 'Platform reliability', ['priya']),
  eng: node('eng', 'workspace-root', 'Engineering', ['priya', 'teo']),
  design: node('design', 'workspace-root', 'Design', ['ines']),
  train: node('train', 'eng', 'Release train', ['teo']),
};

describe('the spaces beside a person', () => {
  it('are the ones that list them, a parent before the spaces inside it', () => {
    expect(listedSpaces('priya', NODES, 'workspace-root')).toEqual(['Engineering', 'Platform reliability']);
    expect(listedSpaces('teo', NODES, 'workspace-root')).toEqual(['Engineering', 'Release train']);
    expect(listedSpaces('ines', NODES, 'workspace-root')).toEqual(['Design']);
  });

  it('are none for someone only the workspace lists', () => {
    expect(listedSpaces('mara', NODES, 'workspace-root')).toEqual([]);
  });

  it('read as their names, or "All" for someone who reaches every space through the workspace', () => {
    expect(spacesSummary(['Engineering', 'Platform reliability'])).toBe('Engineering, Platform reliability');
    expect(spacesSummary([])).toBe('All');
  });

  it('are found whatever id the workspace goes by', () => {
    const hosted: { eng: { id: string; parent_id: string; name: string; members: string[]; }; rel: { id: string; parent_id: string; name: string; members: string[]; }; } = { eng: node('eng', 'ws-7f3a', 'Engineering', ['priya']), rel: node('rel', 'eng', 'Platform reliability', ['priya']) };
    expect(listedSpaces('priya', hosted, 'workspace-root')).toEqual(['Engineering', 'Platform reliability']);
  });

  it('never count the workspace itself as a space', () => {
    const withRoot: { 'workspace-root': { id: string; parent_id: string; name: string; members: string[]; }; rel: { id: string; parent_id: string; name: string; members: string[]; }; eng: { id: string; parent_id: string; name: string; members: string[]; }; design: { id: string; parent_id: string; name: string; members: string[]; }; train: { id: string; parent_id: string; name: string; members: string[]; }; } = { ...NODES, 'workspace-root': node('workspace-root', '', 'Tidewater Labs', ['mara', 'priya']) };
    expect(listedSpaces('mara', withRoot, 'workspace-root')).toEqual([]);
  });
});
