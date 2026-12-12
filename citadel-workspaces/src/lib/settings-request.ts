/**
 * A request to open Settings at a section, from anywhere: the document's encryption lock asks for
 * Sign-in and devices. One store, answered by the top bar, which goes to the section's page
 * (use-settings-requests.ts) -- so a caller needs no Settings code, and no path from it to the
 * connection layer (the Docs harness is held to none: docs-harness-never-reaches-the-agent).
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { SettingsSection } from '@/lib/settings/sections';

/** The section asked for and not yet opened; null when nothing is pending. */
export const settingsRequest: ValueStore<SettingsSection | null> = createValueStore<SettingsSection | null>('settings-request', null);

export const requestSettings = (section: SettingsSection): void => settingsRequest.set(section);
