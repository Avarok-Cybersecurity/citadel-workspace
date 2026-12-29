/**
 * Where an account link opens once the account is (`?open=`): what a native
 * notice was about. The target is an id, a fixed word or a wake link's token,
 * never content, so a link carries nothing a history entry or a log line
 * should not. A wake token opens only through its own account's session, as a
 * pushed notice's does (share/pending-redirect.ts).
 *
 * The landing page reads it before the workspace exists, so it is stashed
 * (in sessionStorage, below) and taken by whichever part of the workspace opens that kind of thing
 * (NotificationCenter for conversations, calls and requests; TopBar for the
 * settings), once.
 */
import { browserSessionStorage, type HandoffStorage } from '@/lib/chat/draft-handoff';

export type LinkTarget =
  | { readonly kind: 'conversation' | 'call'; readonly peerCid: bigint }
  | { readonly kind: 'requests' }
  | { readonly kind: 'settings' }
  /** Settings at VPN: what the agent's "VPN turned off" notice opens. */
  | { readonly kind: 'vpn-settings' }
  /** The node an app's notice was raised on (the agent's `node:<id>`), opened as its card opens it. */
  | { readonly kind: 'node'; readonly nodeId: string }
  /**
   * The account's sign-in itself, even while its session is live: what the agent's "sign in
   * again" notice opens once a session's resume credential has run out. Acted on by the link
   * (open-account-link.ts), never stashed: there is nothing in the workspace to open.
   */
  | { readonly kind: 'sign-in' }
  /**
   * A member's wake, raised by the agent (`wake:<token>`): kept as a wake link for the account
   * (keep-link-target.ts), never stashed here.
   */
  | { readonly kind: 'wake'; readonly token: string };

/** `?open=` for the account's sign-in. */
export const SIGN_IN_TARGET: string = 'sign-in';

const U64_MAX: bigint = 18446744073709551615n;
const PEER_TARGET: RegExp = /^(conversation|call):([1-9][0-9]{0,19})$/;
/** A node id and nothing else: a v4 uuid or `workspace-root` (the agent checks the same). */
const NODE_TARGET: RegExp = /^node:([A-Za-z0-9_-]{1,128})$/;
/** 32 random bytes, base64url without padding, as the server mints a wake link's token. */
const WAKE_TARGET: RegExp = /^wake:([A-Za-z0-9_-]{43})$/;

/** The target `raw` names, or null for anything else. */
export function parseLinkTarget(raw: string): LinkTarget | null {
  if (raw === 'requests') return { kind: 'requests' };
  if (raw === 'settings:notifications') return { kind: 'settings' };
  if (raw === 'settings:vpn') return { kind: 'vpn-settings' };
  if (raw === SIGN_IN_TARGET) return { kind: 'sign-in' };
  const node: RegExpExecArray | null = NODE_TARGET.exec(raw);
  if (node) return { kind: 'node', nodeId: node[1] };
  const wake: RegExpExecArray | null = WAKE_TARGET.exec(raw);
  if (wake) return { kind: 'wake', token: wake[1] };
  const match: RegExpExecArray | null = PEER_TARGET.exec(raw);
  if (!match) return null;
  const peerCid: bigint = BigInt(match[2]);
  if (peerCid > U64_MAX) return null;
  return { kind: match[1] === 'call' ? 'call' : 'conversation', peerCid };
}

/** The words `parseLinkTarget` reads: the inverse, so a stored target is parsed again on the way out. */
export function linkTargetText(target: LinkTarget): string {
  switch (target.kind) {
    case 'conversation':
    case 'call':
      return `${target.kind}:${target.peerCid.toString()}`;
    case 'node':
      return `node:${target.nodeId}`;
    case 'wake':
      return `wake:${target.token}`;
    case 'settings':
      return 'settings:notifications';
    case 'vpn-settings':
      return 'settings:vpn';
    case 'requests':
    case 'sign-in':
      return target.kind;
  }
}

/**
 * Held in this tab's sessionStorage, not in memory: a sign-in or a claim that reloads the page
 * between the link and the workspace dropped a target held in a module variable, and the call or
 * message a notice was for was forgotten (owner report, 2026-12-22). Memory only where storage
 * refuses. Parsed again when read, so a tampered value opens nothing.
 */
const STORAGE_KEY: string = 'citadel.link-target';
let inMemory: LinkTarget | null = null;

export function stashLinkTarget(target: LinkTarget): void {
  const storage: HandoffStorage | null = browserSessionStorage();
  try {
    if (storage === null) throw new Error('no session storage');
    storage.setItem(STORAGE_KEY, linkTargetText(target));
    inMemory = null;
  } catch {
    inMemory = target;
  }
}

function stored(): LinkTarget | null {
  if (inMemory !== null) return inMemory;
  const storage: HandoffStorage | null = browserSessionStorage();
  try {
    const raw: string | null = storage?.getItem(STORAGE_KEY) ?? null;
    return raw === null ? null : parseLinkTarget(raw);
  } catch {
    return null;
  }
}

function forget(): void {
  inMemory = null;
  try {
    browserSessionStorage()?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to forget where storage cannot be reached.
  }
}

/** The stashed target if it is one of `kinds`; it is gone afterwards. A malformed one is dropped. */
export function takeLinkTarget<K extends LinkTarget['kind']>(kinds: readonly K[]): Extract<LinkTarget, { kind: K }> | null {
  const target: LinkTarget | null = stored();
  if (target === null) {
    forget();
    return null;
  }
  if (!(kinds as readonly string[]).includes(target.kind)) return null;
  forget();
  return target as Extract<LinkTarget, { kind: K }>;
}
