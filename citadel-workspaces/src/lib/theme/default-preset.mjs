/**
 * The preset a workspace that never chose is drawn in: its id and the name people see. The one
 * place either is written. presets.ts builds the preset from it; the integration specs, which
 * cannot compile the app's sources, read it from here too (default-preset.d.mts).
 */
export const DEFAULT_PRESET = Object.freeze({ id: 'celestial', name: 'Celestial' });
