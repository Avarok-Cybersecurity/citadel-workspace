/**
 * The dialogs that make, change and delete a level say "space", or the name an administrator gave
 * that level, and the new one says in a line what a space is for.
 *
 * No mocks: nothing here is submitted, so nothing reaches the agent.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { EntityTypeConfig, TreeSchema } from 'citadel-workspace-client-ts';
import { setTreeSchema } from '@/lib/entity-type-registry';
import { domainNode } from '@/components/layout/sidebar/__tests__/render-hierarchy';
import { NodeDeleteDialog } from '@/components/layout/sidebar/NodeDeleteDialog';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { NodeManagementModal } from '../NodeManagementModal';

const level = (type_name: string, label: string, plural_label: string): EntityTypeConfig =>
  ({ type_name, label, plural_label, icon: 'folder', name_placeholder: '', description_placeholder: '' });
const name = (office: EntityTypeConfig): void =>
  setTreeSchema({ rules: [], entity_type_configs: [office, level('Room', 'Space', 'Spaces')] } as unknown as TreeSchema);

beforeEach((): void => name(level('Office', 'Space', 'Spaces')));

const NODES: DomainNode[] = [
  domainNode('hq', null, 'Office', ['Room'], 'HQ'),
  domainNode('a', 'hq', 'Room', ['Room'], 'A'),
  domainNode('b', 'a', 'Room', ['Room'], 'B'),
];

describe('creating', () => {
  it('asks for a new space and says what one is for', () => {
    render(<NodeManagementModal isOpen onClose={(): void => {}} mode="create" entityType="Office" parentId="root" />);
    expect(screen.getByRole('dialog', { name: 'New space' })).toHaveAccessibleDescription(
      'A place for a team, project or topic, with its own page, chat, calendar and members.',
    );
    expect(screen.getByLabelText(/Space name/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create space' })).toBeInTheDocument();
  });

  it('uses the name an administrator chose', () => {
    name(level('Office', 'Department', 'Departments'));
    render(<NodeManagementModal isOpen onClose={(): void => {}} mode="create" entityType="Office" parentId="root" />);
    expect(screen.getByRole('dialog', { name: 'New department' })).toBeInTheDocument();
  });
});

describe('deleting', () => {
  const open = (node: DomainNode): HTMLElement => {
    render(<NodeDeleteDialog node={node} nodes={NODES} onDelete={(): void => {}} onClose={(): void => {}} />);
    return screen.getByRole('alertdialog');
  };

  it('counts what goes with it', () => {
    expect(open(NODES[0])).toHaveTextContent('This also deletes 2 spaces inside it, with everything in them.');
    expect(screen.getByRole('alertdialog', { name: 'Delete this space?' })).toBeInTheDocument();
  });

  it('counts one as one', () => {
    expect(open(NODES[1])).toHaveTextContent('This also deletes 1 space inside it, with everything in it.');
  });

  it('says nothing of contents it does not have', () => {
    expect(open(NODES[2])).not.toHaveTextContent('also deletes');
  });
});
