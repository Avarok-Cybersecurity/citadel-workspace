/**
 * One list says where the app may be sent from outside the page (app-destinations.json): a
 * sign-in's return, a secure link, a session's last location. It used to be three lists that
 * disagreed -- the last location allowed /files, which is no route, and not /groups/ or /settings.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import DESTINATIONS from '@/app-destinations.json';
import ROUTE_PATHS from '@/app-route-paths.json';
import { isDestination } from '../destinations';
import { isRestorableLocation } from '@/lib/sessions/last-location';
import { validateShareTarget } from '@/lib/share/target-rules';

const SIGNED_IN: readonly string[] = ['/workspace', '/messages', '/directory', '/groups/g-1', '/settings', '/settings/privacy'];

/** Route names mounted inside the WorkspaceLoader layout route of app-routes.tsx. */
function protectedRouteNames(): string[] {
  const source: string = readFileSync(resolve(__dirname, '../../../app-routes.tsx'), 'utf8');
  const start: number = source.indexOf('<WorkspaceLoader>');
  const end: number = source.indexOf('</Route>', start);
  expect(start, 'app-routes.tsx has a WorkspaceLoader layout route').toBeGreaterThan(-1);
  return Array.from(source.slice(start, end).matchAll(/path=\{ROUTE_PATHS\.(\w+)\}/g), (m: RegExpMatchArray) => m[1]);
}

describe('the destination list', () => {
  it('is exactly the routes that need a session', () => {
    const names: string[] = protectedRouteNames();
    expect(names.length).toBe(6);
    expect(Object.keys(DESTINATIONS.destinations).sort()).toEqual([...names].sort());
    for (const name of names) expect(Object.keys(ROUTE_PATHS)).toContain(name);
  });

  it('accepts every signed-in page, with its query', () => {
    for (const path of SIGNED_IN) {
      expect(isDestination(path, 'any'), path).toBe(true);
      expect(isDestination(`${path}?nodeId=abc&tab=2`, 'any'), path).toBe(true);
    }
  });

  it('lets a secure link open only the shareable ones', () => {
    for (const path of ['/workspace', '/messages', '/directory', '/groups/g-1']) expect(validateShareTarget(path), path).toBe(true);
    for (const path of ['/settings', '/settings/privacy']) expect(validateShareTarget(path), path).toBe(false);
  });

  it('keeps a session\'s place in a group or the settings, and never at /files', () => {
    expect(isRestorableLocation('/groups/g-1')).toBe(true);
    expect(isRestorableLocation('/settings/privacy')).toBe(true);
    expect(isRestorableLocation('/files')).toBe(false);
  });

  it.each([
    ['another origin', 'https://evil.example/workspace'],
    ['protocol-relative', '//evil.example/workspace'],
    ['backslash host', '/\\evil.example'],
    ['a scheme', 'javascript:alert(1)'],
    ['an escaped slash', '/%2F%2Fevil.example'],
    ['a dot segment', '/groups/..'],
    ['a traversal', '/workspace/../connect'],
    ['a trailing slash', '/workspace/'],
    ['a deeper path', '/groups/a/b'],
    ['an empty parameter', '/groups/'],
    ['a tab', '/work\tspace'],
    ['a newline', '/workspace\n'],
    ['a way in', '/connect'],
    ['the landing page', '/'],
    ['no route', '/files'],
    ['two nodes', '/workspace?nodeId=a&nodeId=b'],
    ['an empty node', '/workspace?nodeId='],
    ['too long', `/workspace?q=${'a'.repeat(DESTINATIONS.maxBytes)}`],
    ['empty', ''],
  ])('refuses %s', (_why: string, target: string) => {
    expect(isDestination(target, 'any')).toBe(false);
    expect(isRestorableLocation(target)).toBe(false);
    expect(validateShareTarget(target)).toBe(false);
  });
});
