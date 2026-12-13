/**
 * Every place that starts a Citadel App renders it inside AppBoundary: each file that mounts an app
 * through the runtime (`useRuntimeMount`) or binds a first-party app (`useGlueBinding`) also renders
 * the boundary, so no mount path can let an app's failure take the workspace down.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC: string = join(__dirname, '../../../../..');
const DEFINES: ReadonlySet<string> = new Set(['components/office/app-zone/use-placed-app.ts', 'components/office/app-zone/use-glue-binding.ts']);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string): string[] => {
    const path: string = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('where apps are started', () => {
  const starters: string[] = sources(SRC)
    .filter((path: string) => !DEFINES.has(relative(SRC, path)) && /\b(useRuntimeMount|useGlueBinding)\(/.test(readFileSync(path, 'utf8')))
    .map((path: string) => relative(SRC, path));

  it('finds the known mount sites (control: the scan sees them at all)', () => {
    expect(starters).toEqual(expect.arrayContaining(['components/office/app-zone/AppZone.tsx', 'components/office/app-zone/app-tab-hosts.tsx', 'components/office/app-zone/AppPagePane.tsx', 'components/calendar/chat/ChatCalendar.tsx', 'components/calendar/background/WithCalendar.tsx']));
  });

  it('renders each inside AppBoundary', () => {
    const bare: string[] = starters.filter((path: string) => !readFileSync(join(SRC, path), 'utf8').includes('<AppBoundary '));
    expect(bare).toEqual([]);
  });
});
