/**
 * The workspace's material and strength, riding beside its palette.
 *
 * They go INSIDE the theme envelope (`{ v: 1, theme, appearance }`), not beside it and not under a
 * new version: the server stores whatever JSON `UpdateWorkspaceTheme` is given under
 * `metadata.theme`, so this needs no server or protocol change, and a client from before materials
 * reads `v` and `theme`, finds both as it expects, and ignores the rest. Bumping `v` would have
 * made every such client fall back to the default palette.
 *
 * The cost of that compatibility is stated rather than hidden: when an old client saves a palette
 * it writes an envelope without `appearance`, and the workspace reads as "chosen before materials"
 * again, which is classic. Nothing breaks; the admin sets the material again from a current client.
 */
import type { WorkspaceTheme } from '../theme-types';
import { deserializeTheme } from '../theme-serialization';
import { metadataDocument, type MetadataSource } from '@/lib/workspace-metadata/metadata-document';
import type { AppearanceChoice } from './material-types';
import { parseAppearance, type WorkspaceChoice } from './theme-choice';

const ENVELOPE_VERSION: number = 1;

export function serializeThemeChoice(theme: WorkspaceTheme, appearance: AppearanceChoice): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ v: ENVELOPE_VERSION, theme, appearance }));
}

export function deserializeAppearance(metadata: MetadataSource): AppearanceChoice | null {
  const envelope: unknown = metadataDocument(metadata)?.theme;
  if (typeof envelope !== 'object' || envelope === null) return null;
  const { v, appearance } = envelope as Record<string, unknown>;
  return v === ENVELOPE_VERSION ? parseAppearance(appearance) : null;
}

export function workspaceChoiceOf(metadata: MetadataSource): WorkspaceChoice {
  const savedTheme: WorkspaceTheme | null = deserializeTheme(metadata);
  // An appearance without a readable palette is not a choice anyone made: treat the pair as absent.
  return { savedTheme, appearance: savedTheme === null ? null : deserializeAppearance(metadata) };
}
