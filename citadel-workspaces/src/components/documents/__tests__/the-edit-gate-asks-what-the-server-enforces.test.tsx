/**
 * The Docs edit gate offers editing exactly when the server would store the edit. The server's
 * rule is `documents::required_permission` in Rust, exported by a Rust test to
 * citadel-workspace-types/bindings/document-permissions.json; a page's Append needs what that file
 * says, so a member's role decides the gate and the server alike.
 *
 * Two mocks, both at an I/O edge: `usePermission` answers from a role's permissions instead of
 * asking the server (the question it is asked is the thing under test), and the tab identity is
 * absent so nothing is kept on the device.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Permission } from 'citadel-workspace-client-ts';
import type { UsePermissionResult } from '@/hooks/use-permission-result';

interface DocumentPermissions {
  readonly page: { readonly append: Permission; readonly store_snapshot: Permission };
}

const SERVER: DocumentPermissions = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../../citadel-workspace-types/bindings/document-permissions.json'), 'utf8'),
) as DocumentPermissions;

let held: ReadonlySet<Permission> = new Set<Permission>();

vi.mock('@/hooks/use-permission', () => ({
  usePermission: (_node: string, permission: Permission): UsePermissionResult => ({
    allowed: held.has(permission), loading: false, reason: null, unanswered: false, answered: true, refresh: (): Promise<void> => Promise.resolve(),
  }),
}));
vi.mock('@/hooks/use-tab-identity', () => ({ useTabIdentity: (): null => null }));

const { useEditGate } = await import('../use-edit-gate');

const gateFor = (permissions: readonly Permission[]): boolean => {
  held = new Set<Permission>(permissions);
  return renderHook(() => useEditGate('node-1')).result.current.enabled;
};

afterEach(() => {
  held = new Set<Permission>();
});

describe('the Docs edit gate asks what the server enforces', () => {
  it('reads the server rule: a page is written with what Append and StoreSnapshot need', () => {
    expect(SERVER.page.append).toBe(SERVER.page.store_snapshot);
  });

  it('refuses a member whose role edits content but not documents, as the server refuses their Append', () => {
    const role: Permission[] = ['ViewContent', 'EditContent'];
    expect(role.includes(SERVER.page.append)).toBe(false);
    expect(gateFor(role)).toBe(false);
  });

  it('offers editing to a member whose role holds what Append needs, and nothing else', () => {
    const role: Permission[] = ['ViewContent', SERVER.page.append];
    expect(gateFor(role)).toBe(true);
  });
});
