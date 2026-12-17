/**
 * The Add TURN server form's fields as typed, the rules they must meet, and the input they become.
 * Pure: no I/O, no clock.
 */
import type { CredentialKind, TurnCredentials, TurnPriority, TurnServerInput } from './types';

export interface TurnServerDraft {
  label: string;
  region: string;
  /** One URL per line. */
  urlsText: string;
  credentialKind: CredentialKind;
  username: string;
  password: string;
  sharedSecret: string;
  ttlSeconds: string;
  priority: TurnPriority;
  enabled: boolean;
}

export type DraftField = 'label' | 'region' | 'urls' | 'username' | 'password' | 'sharedSecret' | 'ttlSeconds';
export const DRAFT_FIELDS: readonly DraftField[] = ['label', 'region', 'urls', 'username', 'password', 'sharedSecret', 'ttlSeconds'];
/** Every field's error, null where its rule is met: a new field does not compile until it has a rule. */
export type DraftErrors = { readonly [K in DraftField]: string | null };

export const MAX_LABEL_CHARS: number = 40;
export const MIN_PASSWORD_CHARS: number = 8;
export const MIN_SECRET_CHARS: number = 16;
export const MIN_TTL_SECONDS: number = 60;
export const MAX_TTL_SECONDS: number = 86_400;

/** An empty form: nothing chosen that the admin did not choose, credentials never pre-filled. */
export const BLANK_DRAFT: Readonly<TurnServerDraft> = Object.freeze({
  label: '', region: '', urlsText: '', credentialKind: 'static', username: '', password: '',
  sharedSecret: '', ttlSeconds: '3600', priority: 'before', enabled: true,
});

const URL_SHAPE: RegExp = /^turns?:([a-z0-9.-]+)(?::(\d{1,5}))?(?:\?transport=(?:udp|tcp))?$/i;
const LABEL_OF_HOST: RegExp = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

/** Whether one line is a `turn:` or `turns:` URL with a real host and, if given, a port in 1-65535. */
export function isTurnUrl(url: string): boolean {
  const m: RegExpExecArray | null = URL_SHAPE.exec(url);
  if (m === null) return false;
  if (!m[1].split('.').every((part: string): boolean => LABEL_OF_HOST.test(part))) return false;
  if (m[2] === undefined) return true;
  const port: number = Number(m[2]);
  return port >= 1 && port <= 65_535;
}

/** The URL lines, trimmed, blank lines dropped. */
export function urlLines(text: string): string[] {
  return text.split(/\r?\n/).map((s: string): string => s.trim()).filter((s: string): boolean => s.length > 0);
}

function labelError(d: TurnServerDraft): string | null {
  const label: string = d.label.trim();
  if (label.length === 0) return 'Give it a name members will recognise.';
  return label.length > MAX_LABEL_CHARS ? `At most ${MAX_LABEL_CHARS} characters.` : null;
}

function urlsError(d: TurnServerDraft): string | null {
  const urls: string[] = urlLines(d.urlsText);
  if (urls.length === 0) return 'Add at least one URL.';
  const bad: string | undefined = urls.find((u: string): boolean => !isTurnUrl(u));
  if (bad === undefined) return null;
  return /^turns?:/i.test(bad)
    ? `“${bad}” needs a host name, a port from 1 to 65535 if any, and ?transport=udp or tcp if any.`
    : `“${bad}” must start with turn: or turns: (e.g. turns:turn.example.org:5349?transport=tcp).`;
}

function ttlError(d: TurnServerDraft): string | null {
  const ttl: number = Number(d.ttlSeconds.trim());
  const ok: boolean = d.ttlSeconds.trim() !== '' && Number.isInteger(ttl) && ttl >= MIN_TTL_SECONDS && ttl <= MAX_TTL_SECONDS;
  return ok ? null : `Between ${MIN_TTL_SECONDS} and ${MAX_TTL_SECONDS} seconds.`;
}

export function draftErrors(d: TurnServerDraft): DraftErrors {
  const isStatic: boolean = d.credentialKind === 'static';
  return {
    label: labelError(d),
    region: d.region.trim().length === 0 ? 'Choose the region closest to the server.' : null,
    urls: urlsError(d),
    username: isStatic && d.username.trim().length === 0 ? 'Required.' : null,
    password: isStatic && d.password.length < MIN_PASSWORD_CHARS ? `At least ${MIN_PASSWORD_CHARS} characters.` : null,
    sharedSecret: !isStatic && d.sharedSecret.length < MIN_SECRET_CHARS ? `At least ${MIN_SECRET_CHARS} characters.` : null,
    ttlSeconds: isStatic ? null : ttlError(d),
  };
}

/** The fields whose rule is unmet. */
export function failingFields(e: DraftErrors): DraftField[] {
  return DRAFT_FIELDS.filter((f: DraftField): boolean => e[f] !== null);
}

/** The errors to show: a field's error only once the field has been left. */
export function touchedErrors(e: DraftErrors, touched: ReadonlySet<DraftField>): DraftErrors {
  const shown: { [K in DraftField]: string | null } = { ...e };
  for (const f of DRAFT_FIELDS) if (!touched.has(f)) shown[f] = null;
  return shown;
}

/** The input a valid draft becomes; null while any rule is unmet. */
export function inputFromDraft(d: TurnServerDraft): TurnServerInput | null {
  if (failingFields(draftErrors(d)).length > 0) return null;
  const credentials: TurnCredentials = d.credentialKind === 'static'
    ? { kind: 'static', username: d.username.trim(), password: d.password }
    : { kind: 'secret', sharedSecret: d.sharedSecret, ttlSeconds: Number(d.ttlSeconds.trim()) };
  return { label: d.label.trim(), region: d.region.trim(), urls: urlLines(d.urlsText), credentials, priority: d.priority, enabled: d.enabled };
}

/** The draft after a save: the non-secret fields kept, every credential field emptied. */
export function withoutSecrets(d: TurnServerDraft): TurnServerDraft {
  return { ...d, password: '', sharedSecret: '' };
}
