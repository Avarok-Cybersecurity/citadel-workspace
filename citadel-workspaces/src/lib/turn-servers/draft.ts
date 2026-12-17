/**
 * The Add TURN server form's fields as typed, the rules they must meet, and the wire draft they
 * become. The rules are the server's (citadel-workspace-types/src/workspace_turn_validate.rs),
 * and every bound is the WorkspaceTurnLimits its last `Servers` answer carried: none is restated
 * here. Checked only so the form can say so before sending; the server stays the authority and
 * its refusal is shown as it words it. Pure: no I/O, no clock.
 */
import type { WorkspaceTurnCredentialKind, WorkspaceTurnCredentials, WorkspaceTurnLimits, WorkspaceTurnPriority, WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { turnUrlProblem } from './turn-url';
import { countryName } from '@/lib/country/country-flag';

export interface TurnServerDraft {
  label: string;
  /** As typed; blank is no region, sent as none and shown to members as nothing. */
  region: string;
  /** As typed (two letters, an ISO 3166-1 alpha-2 code); blank is none, and members see no flag. */
  country: string;
  /** One URL per line. */
  urlsText: string;
  credentialKind: WorkspaceTurnCredentialKind;
  username: string;
  password: string;
  sharedSecret: string;
  /** A shared secret's credential lifetime, as typed. */
  lifetimeSecs: string;
  priority: WorkspaceTurnPriority;
  enabled: boolean;
}

export type DraftField = 'label' | 'region' | 'country' | 'urls' | 'username' | 'password' | 'sharedSecret' | 'lifetimeSecs';
export const DRAFT_FIELDS: readonly DraftField[] = ['label', 'region', 'country', 'urls', 'username', 'password', 'sharedSecret', 'lifetimeSecs'];
/** Every field's error, null where its rule is met: a new field does not compile until it has a rule. */
export type DraftErrors = { readonly [K in DraftField]: string | null };

/** An empty form: nothing chosen that the admin did not choose, credentials never pre-filled. */
export const BLANK_DRAFT: Readonly<TurnServerDraft> = Object.freeze({
  label: '', region: '', country: '', urlsText: '', credentialKind: 'Static', username: '', password: '',
  sharedSecret: '', lifetimeSecs: '3600', priority: 'BeforeCitadel', enabled: true,
});

/** Characters as the server counts them (Unicode scalar values, not UTF-16 units). */
const chars = (text: string): number => [...text].length;
// eslint-disable-next-line no-control-regex -- the server refuses control characters; this finds them.
const CONTROL_CHAR: RegExp = /[\u0000-\u001f\u007f-\u009f]/;

/** The server's `text_ok`, on text the form trims before sending. */
function textProblem(text: string, max: number, empty: string): string | null {
  const t: string = text.trim();
  if (t.length === 0) return empty;
  if (chars(t) > max) return `At most ${max} characters.`;
  return CONTROL_CHAR.test(t) ? 'No control characters.' : null;
}

/** The server's `secret_ok`: sent exactly as typed. */
function secretProblem(text: string, min: number, max: number): string | null {
  const n: number = chars(text);
  if (n < min || n > max) return `${min} to ${max} characters.`;
  return CONTROL_CHAR.test(text) ? 'No control characters.' : null;
}

/** The URL lines, trimmed, blank lines dropped. */
export function urlLines(text: string): string[] {
  return text.split(/\r?\n/).map((s: string): string => s.trim()).filter((s: string): boolean => s.length > 0);
}

function urlsProblem(text: string, max: number): string | null {
  const urls: string[] = urlLines(text);
  if (urls.length === 0) return 'Add at least one URL.';
  if (urls.length > max) return `At most ${max} URLs.`;
  for (const [i, url] of urls.entries()) {
    const why: string | null = turnUrlProblem(url);
    if (why !== null) return `URL ${i + 1} ${why} (e.g. turns:turn.example.org:5349?transport=tcp).`;
  }
  return null;
}

function lifetimeProblem(text: string, min: number, max: number): string | null {
  const secs: number = Number(text.trim());
  const ok: boolean = text.trim() !== '' && Number.isInteger(secs) && secs >= min && secs <= max;
  return ok ? null : `Between ${min} and ${max} seconds.`;
}

function usernameProblem(text: string, max: number): string | null {
  if (text.trim().length === 0) return 'Required.';
  if (text.trim() !== text) return 'No spaces at the start or end.';
  if (chars(text) > max) return `At most ${max} characters.`;
  return CONTROL_CHAR.test(text) ? 'No control characters.' : null;
}

/** The region to send: as typed, trimmed, or none when blank (never a blank name). */
function regionOf(d: TurnServerDraft): string | null {
  const region: string = d.region.trim();
  return region.length === 0 ? null : region;
}

/** The country to send: as typed, trimmed and in capitals, or none when blank (never a guess). */
function countryOf(d: TurnServerDraft): string | null {
  const code: string = d.country.trim().toUpperCase();
  return code.length === 0 ? null : code;
}

/** The server's shape rule (two capital letters), and a code some country has: a flag is drawn from it. */
function countryProblem(d: TurnServerDraft): string | null {
  const code: string | null = countryOf(d);
  if (code === null) return null;
  if (!/^[A-Z]{2}$/.test(code)) return 'Two letters, the country\'s ISO code (e.g. DE), or leave it blank.';
  return countryName(code) === null ? 'No country has this code.' : null;
}

/** Each field's error against the server's served `limits`. */
export function draftErrors(d: TurnServerDraft, limits: WorkspaceTurnLimits): DraftErrors {
  const isStatic: boolean = d.credentialKind === 'Static';
  return {
    label: textProblem(d.label, limits.max_label_chars, 'Give it a name members will recognise.'),
    region: regionOf(d) === null ? null : textProblem(d.region, limits.max_region_chars, ''),
    country: countryProblem(d),
    urls: urlsProblem(d.urlsText, limits.max_urls),
    username: isStatic ? usernameProblem(d.username, limits.max_username_chars) : null,
    password: isStatic ? secretProblem(d.password, limits.min_password_chars, limits.max_password_chars) : null,
    sharedSecret: isStatic ? null : secretProblem(d.sharedSecret, limits.min_shared_secret_chars, limits.max_shared_secret_chars),
    lifetimeSecs: isStatic ? null : lifetimeProblem(d.lifetimeSecs, limits.min_rest_lifetime_secs, limits.max_rest_lifetime_secs),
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

/** The wire draft a valid form becomes, credentials included; null while any rule is unmet. */
export function wireDraft(d: TurnServerDraft, limits: WorkspaceTurnLimits): WorkspaceTurnServerDraft | null {
  if (failingFields(draftErrors(d, limits)).length > 0) return null;
  const isStatic: boolean = d.credentialKind === 'Static';
  const credentials: WorkspaceTurnCredentials = isStatic
    ? { Static: { username: d.username, password: d.password } }
    : { SharedSecret: { secret: d.sharedSecret } };
  return {
    label: d.label.trim(), urls: urlLines(d.urlsText), region: regionOf(d), country: countryOf(d), priority: d.priority, enabled: d.enabled,
    // A shared secret requires a lifetime; a static pair must send none.
    credential_lifetime_secs: isStatic ? null : Number(d.lifetimeSecs.trim()),
    credentials,
  };
}

/** A saved server as a form for new credentials: its fields kept, the credentials blank. */
export function draftForNewCredentials(s: WorkspaceTurnServer): TurnServerDraft {
  return {
    ...BLANK_DRAFT, label: s.label, region: s.region ?? '', country: s.country ?? '', urlsText: s.urls.join('\n'), priority: s.priority, enabled: s.enabled,
    credentialKind: s.credential_kind, lifetimeSecs: String(s.credential_lifetime_secs ?? BLANK_DRAFT.lifetimeSecs),
  };
}

/** The Update that switches a saved server on or off and changes nothing else: credentials kept. */
export function enabledDraft(s: WorkspaceTurnServer, enabled: boolean): WorkspaceTurnServerDraft {
  return {
    label: s.label, urls: [...s.urls], region: s.region, country: s.country, priority: s.priority, enabled,
    credential_lifetime_secs: s.credential_lifetime_secs, credentials: null,
  };
}

/** The draft after a save attempt: the non-secret fields kept, every credential field emptied. */
export function withoutSecrets(d: TurnServerDraft): TurnServerDraft {
  return { ...d, password: '', sharedSecret: '' };
}
