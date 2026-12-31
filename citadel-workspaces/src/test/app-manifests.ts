/**
 * Manifests and listings for marketplace tests, built from the shared base manifest
 * (apps/catalogue/fixtures/manifest-cases.json: the Rust tests' valid manifest) with named changes,
 * so every test listing is one the kernel's rules accept.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AppListing, AppManifest, Capability, CapabilityRequest } from 'citadel-workspace-client-ts';

export { installOf, PUBLISHER_KEY } from './app-install-fixture';

const CASES: string = resolve(__dirname, '../../../apps/catalogue/fixtures/manifest-cases.json');
const BASE: Record<string, unknown> = (JSON.parse(readFileSync(CASES, 'utf8')) as { base: Record<string, unknown> }).base;

export const OTHER_KEY: string = 'cd'.repeat(1952);

/** Fields of the base manifest a test replaces, as the manifest types them; `key` is the publisher's. */
const OVERRIDABLE = ['id', 'version', 'name', 'summary', 'description', 'categories', 'audience', 'scopes', 'surfaces', 'capabilities', 'icon', 'limits', 'opens', 'creates'] as const satisfies readonly (keyof AppManifest)[];
export type ManifestChanges = Partial<Pick<AppManifest, (typeof OVERRIDABLE)[number]>> & { key?: string };

export function manifestJson(c: ManifestChanges = {}): Record<string, unknown> {
  const m: Record<string, unknown> = structuredClone(BASE);
  const publisher: Record<string, unknown> = m.publisher as Record<string, unknown>;
  if (c.key !== undefined) publisher.mldsa65_public_key = c.key;
  for (const k of OVERRIDABLE) {
    if (c[k] !== undefined) m[k] = c[k];
  }
  // The manifest is JSON on the wire; its u64 is a plain number there.
  if (c.opens !== undefined) m.opens = { ...c.opens, max_bytes: Number(c.opens.max_bytes) };
  if (c.version !== undefined) delete m.previous_versions;
  return m;
}

export function listingOf(c: ManifestChanges = {}, origin: 'global' | 'workspace' = 'global'): AppListing {
  return {
    source: origin === 'global' ? { Global: { catalogue_version: 1n } } : { WorkspaceRegistry: { entry_id: `entry-${c.id ?? 'com.acme.kanban'}` } },
    manifest_bytes: new TextEncoder().encode(JSON.stringify(manifestJson(c))),
    signature: '0'.repeat(6618),
  };
}

export const cap = (name: Capability, optional: boolean = false, hosts?: string[]): CapabilityRequest =>
  hosts === undefined ? { cap: name, why: `Needs ${name}`, optional } : { cap: name, why: `Needs ${name}`, optional, hosts };
