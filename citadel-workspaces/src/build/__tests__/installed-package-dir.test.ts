/**
 * Where an installed package is found from the Vite config's directory, walking up node_modules
 * as Node does: the dev container mounts it beside the config (/app/node_modules), a local
 * checkout hoists it to the repository root.
 */
import { describe, expect, it } from 'vitest';
import { installedPackageDir } from '../installed-package-dir';

const NAME: string = 'citadel-internal-service-wasm-client';
const present = (...dirs: string[]) => (dir: string): boolean => dirs.includes(dir);

describe('installedPackageDir', () => {
  it('finds the copy beside the config, as the dev container mounts it', () => {
    const dir: string = installedPackageDir(NAME, '/app', present(`/app/node_modules/${NAME}`));
    expect(dir).toBe(`/app/node_modules/${NAME}`);
  });

  it('finds the copy hoisted to the repository root, as a local checkout installs it', () => {
    const dir: string = installedPackageDir(NAME, '/repo/citadel-workspaces', present(`/repo/node_modules/${NAME}`));
    expect(dir).toBe(`/repo/node_modules/${NAME}`);
  });

  it('prefers the nearest copy, as Node does', () => {
    const near: string = `/repo/citadel-workspaces/node_modules/${NAME}`;
    expect(installedPackageDir(NAME, '/repo/citadel-workspaces', present(near, `/repo/node_modules/${NAME}`))).toBe(near);
  });

  it('fails, naming the package and where it looked from, when no copy is installed', () => {
    expect(() => installedPackageDir(NAME, '/app', present())).toThrow(`${NAME} is not installed above /app`);
  });
});
