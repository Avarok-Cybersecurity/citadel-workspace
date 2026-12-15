/**
 * How an app tells the file manager that it opened a file: the one channel, and its rules.
 *
 * The host hands an app a file (the file manager opening it in Citadel Docs, say) and, with it, a
 * grant: an opaque id for that file and that open. Once the app has opened it, it sends
 * `{ kind: 'opened', grant }` on its channel. Only that message is accepted. What is recorded
 * (account, target, path, name) is what the host granted, so an app can report only a file it
 * was given, and cannot name one. Messages are untrusted: anything else is refused, unrecorded.
 *
 * One open, one event: the host granting again for the same open (`openId`: a StrictMode double
 * render, a remount after a reconnect) gets the same grant back, and a grant reports once.
 * Pure (SBIO): recording and id generation are handed in.
 */
import { fileKey, isFilePath, type FileRef } from './recent-file';
import type { OpenedFile } from './recent-files-store';

/** Grants remembered: far more opens than one session makes; the oldest go first. */
export const GRANTS_KEPT: number = 256;

export interface GrantedFile extends FileRef {
  /** The account the file was opened under. */
  readonly account: bigint;
  readonly name: string;
  /** How the host named the peer whose storage it is in; null for the server. */
  readonly peerName: string | null;
}

export type OpenReportOutcome =
  | { readonly kind: 'recorded' }
  | { readonly kind: 'repeated' }
  | { readonly kind: 'refused'; readonly reason: string };

/** What an app sends on; it answers what became of the message. */
export type AppOpenChannel = (message: unknown) => OpenReportOutcome;

/** What an app is handed with a file: the grant to report, and its channel. */
export interface OpenReport {
  readonly grant: string;
  readonly tell: AppOpenChannel;
}

export interface OpenGrants {
  /** The host: `appId` is handed `file` for the open `openId`. Returns the grant to give the app. */
  grant(appId: string, file: GrantedFile, openId: string): string;
  /** The channel `appId` reports on. */
  channelFor(appId: string): AppOpenChannel;
}

export interface OpenGrantsDeps {
  readonly record: (account: bigint, opened: OpenedFile) => void;
  /** An unguessable id. */
  readonly newId: () => string;
}

interface Grant {
  readonly appId: string;
  readonly file: GrantedFile;
  reported: boolean;
}

const refused = (reason: string): OpenReportOutcome => ({ kind: 'refused', reason });

/** The grant id an `opened` message carries, or why the message is not one. */
function grantIn(message: unknown): string | OpenReportOutcome {
  if (typeof message !== 'object' || message === null || Array.isArray(message)) return refused('the message is not an object');
  const keys: string[] = Object.keys(message);
  if (keys.length !== 2 || !keys.includes('kind') || !keys.includes('grant')) return refused('an opened message carries its kind and grant, and nothing else');
  const { kind, grant } = message as Record<string, unknown>;
  if (kind !== 'opened') return refused(`no app message is called ${String(kind)}`);
  if (typeof grant !== 'string') return refused('the grant is not a string');
  return grant;
}

export function openGrants({ record, newId }: OpenGrantsDeps): OpenGrants {
  const grants: Map<string, Grant> = new Map<string, Grant>();
  const byOpen: Map<string, string> = new Map<string, string>();

  const forget = (): void => {
    while (grants.size > GRANTS_KEPT) {
      const oldest: string | undefined = grants.keys().next().value;
      if (oldest === undefined) return;
      grants.delete(oldest);
      for (const [open, id] of byOpen) if (id === oldest) byOpen.delete(open);
    }
  };

  return {
    grant: (appId: string, file: GrantedFile, openId: string): string => {
      if (!isFilePath(file.path)) throw new Error(`${file.path} is not a file's path`);
      if (file.target.kind === 'server' && file.peerName !== null) throw new Error('a file on the server is in no peer\'s storage');
      const open: string = `${appId}|${openId}|${file.account.toString()}|${fileKey(file)}`;
      const known: string | undefined = byOpen.get(open);
      if (known !== undefined && grants.has(known)) return known;
      const id: string = newId();
      grants.set(id, { appId, file, reported: false });
      byOpen.set(open, id);
      forget();
      return id;
    },
    channelFor: (appId: string): AppOpenChannel => (message: unknown): OpenReportOutcome => {
      const id: string | OpenReportOutcome = grantIn(message);
      if (typeof id !== 'string') return id;
      const grant: Grant | undefined = grants.get(id);
      if (grant === undefined || grant.appId !== appId) return refused('no such file was given to this app');
      if (grant.reported) return { kind: 'repeated' };
      grant.reported = true;
      const { account, target, path, name, peerName } = grant.file;
      record(account, { target, path, name, peerName, app: appId });
      return { kind: 'recorded' };
    },
  };
}
