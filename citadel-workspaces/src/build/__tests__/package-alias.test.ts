/**
 * The alias that pins the agent client and its subpaths to one copy, over a package's real
 * `exports` map read from the client's own package.json.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Alias } from 'vite';
import { packageAlias, type PackageExports } from '../package-alias';

const NAME: string = 'citadel-internal-service-wasm-client';
const DIR: string = path.resolve(__dirname, '../../../../citadel-internal-service/typescript-client');
const EXPORTS: PackageExports = (JSON.parse(readFileSync(path.join(DIR, 'package.json'), 'utf8')) as { exports: PackageExports }).exports;

function resolveThrough(alias: Alias, id: string): string | null {
  const find: RegExp = alias.find as RegExp;
  if (!find.test(id)) return null;
  const replaced: string = id.replace(find, alias.replacement);
  return (alias.customResolver as (source: string) => string)(replaced);
}

describe('pinning the agent client and its subpaths to one copy', () => {
  const alias: Alias = packageAlias(NAME, DIR, EXPORTS);

  it('resolves the bare import and each subpath to the file its exports name', () => {
    expect(resolveThrough(alias, NAME)).toBe(path.join(DIR, EXPORTS['.'].import));
    expect(resolveThrough(alias, `${NAME}/agent-errors`)).toBe(path.join(DIR, EXPORTS['./agent-errors'].import));
  });

  it('leaves other packages alone, a longer name included', () => {
    expect(resolveThrough(alias, 'citadel-workspace-client-ts')).toBeNull();
    expect(resolveThrough(alias, `${NAME}-extra`)).toBeNull();
  });

  it('refuses a subpath the package does not export', () => {
    expect(() => resolveThrough(alias, `${NAME}/dist/transport/worker-agent.js`)).toThrow(/does not export/);
  });
});
