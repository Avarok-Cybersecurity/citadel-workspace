/**
 * The short sign-in link a terminal prints (sign-in-with-citadel.md §9): `/s#<challenge>.<machine>`,
 * or `/s#<challenge>`. It fits one 80-column line where the four-parameter link takes three, and
 * says no less: the client is `sw-mcp`, its return is the one the allowlist lists, and `state`, which
 * a client that is handed its code by a person never receives, is derived. The issuer checks the same
 * four fields either way.
 *
 * `machine` is the name the link gives, for the person's eyes only: it is not proven, and nothing is
 * decided by it. The fragment keeps both out of every request.
 */
import { CHALLENGE_SHAPE, type AllowlistedClient, type ReturnAllowlist } from './issuer-wire';
import { parseSignInLink, type LinkCheck, type SignInLink } from './link';

interface ShortLink {
  challenge: string;
  machine: string | null;
}

const SHORT_LINK_CLIENT: string = 'sw-mcp';
/** A device slug (sign-in-with-citadel.md §6). */
const MACHINE_SHAPE: RegExp = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
/** 16 bytes of base64url, the shortest `state` the issuer takes. */
const STATE_CHARS: number = 22;

/** The short link in `hash` (`location.hash`), or why it is not one. */
function parseShortLink(hash: string): LinkCheck<ShortLink> {
  const [challenge, machine, ...rest]: string[] = hash.replace(/^#/, '').split('.');
  const shaped: boolean = CHALLENGE_SHAPE.test(challenge) && rest.length === 0 && (machine === undefined || MACHINE_SHAPE.test(machine));
  return shaped ? { ok: true, value: { challenge, machine: machine ?? null } } : { ok: false, reason: 'malformed_link' };
}

/** The four-field link a short one stands for. */
function expandShortLink({ challenge }: ShortLink, allowlist: ReturnAllowlist): LinkCheck<SignInLink> {
  const client: AllowlistedClient | undefined = allowlist.clients[SHORT_LINK_CLIENT];
  if (client === undefined) return { ok: false, reason: 'unknown_client' };
  return { ok: true, value: { client: SHORT_LINK_CLIENT, challenge, state: challenge.slice(0, STATE_CHARS), return: client.returns[0] } };
}

/** A link read from the address bar, before the allowlist is known. */
export interface ReadLink {
  machine: string | null;
  resolve: (allowlist: ReturnAllowlist) => LinkCheck<SignInLink>;
}

/** Either form: the four parameters in `search`, or the short link in `hash` when there are none. */
export function readLink(search: string, hash: string): LinkCheck<ReadLink> {
  if (search === '' && hash !== '') {
    const short: LinkCheck<ShortLink> = parseShortLink(hash);
    if (!short.ok) return short;
    const { value }: { value: ShortLink } = short;
    return { ok: true, value: { machine: value.machine, resolve: (allowlist) => expandShortLink(value, allowlist) } };
  }
  const full: LinkCheck<SignInLink> = parseSignInLink(search);
  return full.ok ? { ok: true, value: { machine: null, resolve: () => full } } : full;
}
