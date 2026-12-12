/**
 * Every level below the workspace is a "Space" until an administrator names it, and then it is
 * that name. Two levels that go by one name are one thing to a person, so they are counted
 * together and never offered as a choice.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import type { EntityTypeConfig, TreeSchema } from 'citadel-workspace-client-ts';
import type { DomainNode } from '../tree-node-types';

type Registry = typeof import('@/lib/entity-type-registry');
type Labels = typeof import('../FocusedTree/level-labels');
type Choice = typeof import('../child-type-choice');

const level = (type_name: string, label: string, plural_label: string): EntityTypeConfig =>
  ({ type_name, label, plural_label, icon: 'folder', name_placeholder: 'n', description_placeholder: 'd' });

const schemaOf = (office: [string, string], room: [string, string]): TreeSchema =>
  ({ rules: [], allow_cycles: false, max_depth: null, entity_type_configs: [level('Office', ...office), level('Room', ...room)] } as unknown as TreeSchema);

const DEFAULT: TreeSchema = schemaOf(['Space', 'Spaces'], ['Space', 'Spaces']);
const ONE_RENAMED: TreeSchema = schemaOf(['Department', 'Departments'], ['Space', 'Spaces']);

const node = (type: string, allowed: string[] = []): DomainNode =>
  ({ id: type, name: 'N', entity_type: { Child: type }, allowed_child_types: allowed } as unknown as DomainNode);

/** Fresh modules: the registry is a singleton, and "no schema yet" is one of the cases. */
async function under(schema: TreeSchema | null): Promise<Labels & Choice & Registry> {
  vi.resetModules();
  const registry: Registry = await import('@/lib/entity-type-registry');
  if (schema) registry.setTreeSchema(schema);
  return { ...registry, ...(await import('../FocusedTree/level-labels')), ...(await import('../child-type-choice')) };
}

afterEach((): void => { vi.resetModules(); });

describe('with the default names', () => {
  it('adds, counts and heads spaces', async () => {
    const t: Labels & Choice = await under(DEFAULT);
    expect(t.addChildLabel(node('Office', ['Room', 'Office']))).toBe('Add space');
    expect(t.childCountLabel([node('Room')])).toBe('1 space');
    expect(t.childCountLabel([node('Room'), node('Office'), node('Room')])).toBe('3 spaces');
    expect(t.pluralLevelLabel([{ Child: 'Office' }, { Child: 'Room' }])).toBe('Spaces');
  });

  it('does not ask which of two spaces to add', async () => {
    const t: Choice = await under(DEFAULT);
    expect(t.childTypeChoice(['Room', 'Office'])).toEqual({ kind: 'one', type: 'Room' });
  });
});

describe('with one level renamed', () => {
  it('uses the chosen name, and still asks between the two', async () => {
    const t: Labels & Choice = await under(ONE_RENAMED);
    expect(t.addChildLabel(node('Office', ['Room', 'Office']))).toBe('Add space or department');
    expect(t.childCountLabel([node('Office'), node('Office')])).toBe('2 departments');
    expect(t.childTypeChoice(['Room', 'Office'])).toEqual({ kind: 'pick', types: ['Room', 'Office'] });
  });

  it('calls a mixture spaces where a bare number would say nothing', async () => {
    const t: Labels = await under(ONE_RENAMED);
    expect(t.childCountLabel([node('Office'), node('Room')])).toBe('2');
    expect(t.countedLevels([node('Office'), node('Room')])).toBe('2 spaces');
    expect(t.countedLevels([node('Office')])).toBe('1 department');
  });
});

describe('before the schema arrives', () => {
  it('says "Space", not the level\'s id', async () => {
    const t: Registry = await under(null);
    expect(t.getEntityMetadata({ Child: 'Office' })).toMatchObject({ label: 'Space', pluralLabel: 'Spaces' });
    expect(t.getEntityMetadata('Workspace').label).toBe('Workspace');
  });

  it('a level the schema has no words for goes by its own type name', async () => {
    const t: Registry = await under(DEFAULT);
    expect(t.getEntityMetadata({ Child: 'Studio' }).label).toBe('Studio');
  });
});
