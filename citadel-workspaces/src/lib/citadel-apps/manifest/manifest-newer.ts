/**
 * The first capability a manifest asks for that is named as one but that this page does not know,
 * or null: apps_manifest_newer.rs. A later release has it, so the app is not malformed.
 */
import { isCapability } from '../host/capabilities';

const NAME: RegExp = /^[a-z_]+(\.[a-z_]+)*$/;
const MAX_NAME_CHARS: number = 64;

const field = (v: unknown, name: string): unknown => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[name] : undefined);

export function newerCapability(manifest: unknown): string | null {
  const asked: unknown = field(manifest, 'capabilities');
  if (!Array.isArray(asked)) return null;
  const names: unknown[] = asked.map((a: unknown): unknown => field(a, 'cap'));
  if (!names.every((n: unknown): n is string => typeof n === 'string')) return null;
  return names.find((n: string): boolean => n.length <= MAX_NAME_CHARS && NAME.test(n) && !isCapability(n)) ?? null;
}
