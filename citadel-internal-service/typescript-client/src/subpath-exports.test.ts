/**
 * The package's narrow entry points ("exports" subpaths). A page imports these, not the barrel,
 * where it must not download every transport up front: a bundler follows each re-export of the
 * barrel, so one import of it puts the worker, WebRTC, standby and handover code in the importer's
 * graph. What is checked here:
 *   - every subpath names a built module, and its types, for both resolutions consumers use
 *     ("exports" for bundlers, "typesVersions" for `moduleResolution: node`);
 *   - a subpath's values are the barrel's very objects, so `instanceof` holds whichever a page used;
 *   - the narrow modules do not reach the worker transport, which is what they exist to avoid.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_DIR: string = resolve(dirname(fileURLToPath(import.meta.url)), '..');
interface Conditions { types: string; import: string; default: string }
interface PackageJson { exports: Record<string, Conditions>; typesVersions: { '*': Record<string, string[]> } }
const PKG: PackageJson = JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')) as PackageJson;
const SUBPATHS: string[] = Object.keys(PKG.exports).filter((key: string): boolean => key !== '.');

/** The modules each narrow subpath loads, followed through relative imports (type-only ones are erased). */
function staticGraph(entry: string): Set<string> {
    const seen: Set<string> = new Set([entry]);
    const queue: string[] = [entry];
    for (let i = 0; i < queue.length; i++) {
        const source: string = readFileSync(queue[i], 'utf8');
        for (const match of source.matchAll(/^(?:import|export)\s[^;]*?from\s+'(\.[^']+)'/gm)) {
            const next: string = resolve(dirname(queue[i]), match[1]);
            if (!seen.has(next)) { seen.add(next); queue.push(next); }
        }
    }
    return seen;
}

describe('the narrow entry points', () => {
    it('are there to use', () => {
        assert.deepEqual(SUBPATHS.sort(), ['./agent-errors', './agent-store', './client', './loopback-transport', './type-guards', './types', './webtransport-transport', './worker-transport']);
    });

    for (const subpath of SUBPATHS) {
        it(`${subpath} names a built module and its types, the same for both resolutions`, () => {
            const target: Conditions = PKG.exports[subpath];
            assert.equal(target.import, target.default);
            assert.ok(existsSync(join(PACKAGE_DIR, target.import)), `${target.import} is built`);
            assert.ok(existsSync(join(PACKAGE_DIR, target.types)), `${target.types} is built`);
            assert.deepEqual(PKG.typesVersions['*'][subpath.slice(2)], [target.types.slice(2)]);
        });
    }

    it("hand out the barrel's own objects", async () => {
        const barrel: Record<string, unknown> = await import(join(PACKAGE_DIR, PKG.exports['.'].import));
        for (const subpath of SUBPATHS) {
            const narrow: Record<string, unknown> = await import(join(PACKAGE_DIR, PKG.exports[subpath].import));
            for (const [name, value] of Object.entries(narrow)) {
                if (name in barrel) assert.equal(barrel[name], value, `${subpath} ${name}`);
            }
        }
    });

    it('do not reach the worker transport, except the one that is it', () => {
        const worker: string = join(PACKAGE_DIR, PKG.exports['./worker-transport'].import);
        for (const subpath of SUBPATHS.filter((s: string): boolean => s !== './worker-transport')) {
            const graph: Set<string> = staticGraph(join(PACKAGE_DIR, PKG.exports[subpath].import));
            assert.ok(!graph.has(worker), `${subpath} reaches worker-agent.js`);
        }
    });
});
