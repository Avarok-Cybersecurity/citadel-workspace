/**
 * The workspace is the top of the organisation though no server sends it in the tree: its own
 * desktop has a place, so files can be made on it, and every other place is under it.
 * The tree here is as the page holds it, without the workspace.
 */
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { domainNode } from '@/components/layout/sidebar/__tests__/render-hierarchy';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';
import { homeFor } from '@/lib/desktop/desk-files';
import { pathTo, type MapStep } from '@/lib/desktop/desk-map';
import { orgTree, rootOf } from '@/lib/desktop/org-layout';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import type { DeskMap } from '../desk-ports';
import { useDeskMap } from '../use-desk-map';

const NODES: WorkspaceState['nodes'] = {
  ops: { ...domainNode('ops', WORKSPACE_ROOT_ID, 'Office', [], 'Operations'), children: ['desk'] },
  desk: domainNode('desk', 'ops', 'Room', [], 'Incident desk'),
  labs: domainNode('labs', null, 'Office', [], 'Labs'),
};

function mapIn(workspace: Partial<WorkspaceState['workspace']> | undefined): DeskMap['node'] {
  const state: Partial<WorkspaceState> = { workspace: workspace as WorkspaceState['workspace'], nodes: NODES, members: {} };
  const wrapper = ({ children }: { children: ReactNode }): JSX.Element => <MemoryRouter><ConfirmDialogProvider><WorkspaceProvider state={state as WorkspaceState}>{children}</WorkspaceProvider></ConfirmDialogProvider></MemoryRouter>;
  return renderHook((): DeskMap => useDeskMap(7n), { wrapper }).result.current.node;
}
const names = (id: string, node: DeskMap['node']): string[] => pathTo(id, node).map((step: MapStep): string => step.name);

describe('the workspace on the map', () => {
  const node: DeskMap['node'] = mapIn({ id: WORKSPACE_ROOT_ID, name: 'Halden Works' });

  it('has a desktop of its own, whose files have a folder', () => {
    expect(names(WORKSPACE_ROOT_ID, node)).toEqual(['Halden Works']);
    expect(homeFor(pathTo(WORKSPACE_ROOT_ID, node))).toBe('/Desktop/Halden Works');
  });

  it('is above every place, whether the server names it as their parent or names none', () => {
    expect(names('desk', node)).toEqual(['Halden Works', 'Operations', 'Incident desk']);
    for (const from of ['desk', 'labs', WORKSPACE_ROOT_ID]) expect(rootOf(from, node)).toBe(WORKSPACE_ROOT_ID);
    expect([...orgTree(WORKSPACE_ROOT_ID, node).values()].map((p): [string, number] => [p.name, p.depth])).toEqual([['Halden Works', 0], ['Operations', 1], ['Incident desk', 2], ['Labs', 1]]);
  });

  it('is not made up before its record arrives', () => {
    const early: DeskMap['node'] = mapIn(undefined);
    expect(early(WORKSPACE_ROOT_ID)).toBeNull();
    expect(names('desk', early)).toEqual(['Operations', 'Incident desk']);
  });
});
