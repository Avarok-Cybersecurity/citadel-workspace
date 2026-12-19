/**
 * The preview card of a link to something in the workspace, posted in a chat.
 *
 * A card for another site is made by the SENDER's agent and carried in the message
 * (lib/chat/link-card). A workspace link gets none that way (previewAddress refuses this app's
 * own pages), and must not: the sender's view of the target is not the reader's, and a name
 * carried in the message would reach a reader who may not open it. So each reader asks for their
 * own card, with their own session, of their own workspace server (SecureLinksRequest::Preview),
 * which answers only for a member who may view the target. Everyone else sees a plain link.
 *
 * Nothing here is fetched from outside the workspace. A secure link's token is sent only to the
 * server the link names, and only from a session on that server.
 */
import type { LinkPointer, NodePreview } from 'citadel-workspace-client-ts';
import { findLinks } from '@/lib/chat/links/find-links';
import { sessionIsOnServer } from '@/lib/sessions/same-server';
import { parseFileManagerLocation, type FileManagerLocation } from '@/lib/file-manager-location';
import type { PreviewOutcome } from '@/lib/workspace-service/secure-links-operations';
import { readRedirectParams, type PendingRedirect } from './pending-redirect';
import { kindOfTarget, SHARE_KIND_NAMES, validateShareTarget, type ShareKind } from './target-rules';

/** A link that points into the workspace: what to ask about, and the server a secure link names. */
export interface WorkspaceLink {
  pointer: LinkPointer;
  /** A secure link's server; null for an in-app path, which is this session's own. */
  server: string | null;
}

export interface WorkspaceCard {
  kind: ShareKind;
  title: string;
  /** What kind of thing it is, as the share dialog names it ("Folder", or the node's level). */
  label: string;
  /** Where it is: the folder a file or folder is in, the nodes above a node; null when nowhere. */
  place: string | null;
}

/** The workspace link `href` is, read against this page's `origin`; null for anything else. */
export function workspaceLinkOf(href: string, origin: string): WorkspaceLink | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  if (url.pathname === '/') {
    const secure: PendingRedirect | null = readRedirectParams(url.searchParams);
    return secure === null ? null : { pointer: { Token: { token: secure.token } }, server: secure.server };
  }
  const target: string = `${url.pathname}${url.search}`;
  return validateShareTarget(target) ? { pointer: { Target: { target } }, server: null } : null;
}

/** The first link in a message's text that points into the workspace: the one it gets a card for. */
export function workspaceLinkIn(text: string, origin: string): string | null {
  return findLinks(text).map((l) => l.href).find((href: string): boolean => workspaceLinkOf(href, origin) !== null) ?? null;
}

function lastSegment(path: string): string | null {
  const parts: string[] = path.split('/').filter((p: string) => p !== '');
  return parts.length === 0 ? null : parts[parts.length - 1];
}

function nodeCard(node: NodePreview): WorkspaceCard {
  return { kind: 'node', title: node.name, label: node.level, place: node.path.length === 0 ? null : node.path.join(' / ') };
}

function fileCard(kind: 'file' | 'folder', location: FileManagerLocation): WorkspaceCard {
  const name: string = kind === 'file' ? (location.item ?? '') : (lastSegment(location.path) ?? 'Top folder');
  const place: string | null = kind === 'file' ? location.path : (location.path === '/' ? null : location.path.slice(0, location.path.lastIndexOf('/')) || '/');
  return { kind, title: name, label: SHARE_KIND_NAMES[kind], place };
}

/** The card a server's preview answer makes; null when it says nothing a card can show. */
export function cardOf(outcome: PreviewOutcome): WorkspaceCard | null {
  if (outcome.kind !== 'previewed' || !validateShareTarget(outcome.target)) return null;
  const kind: ShareKind | null = kindOfTarget(outcome.target);
  if (kind === null) return null;
  const params: URLSearchParams = new URLSearchParams(outcome.target.slice(outcome.target.indexOf('?') + 1));
  switch (kind) {
    case 'node':
      return outcome.node === null ? null : nodeCard(outcome.node);
    case 'file':
    case 'folder':
      return fileCard(kind, parseFileManagerLocation(params));
    case 'peer-chat': {
      const who: string | null = params.get('p2pUser');
      return { kind, title: who === null ? SHARE_KIND_NAMES[kind] : `Chat with ${who}`, label: SHARE_KIND_NAMES[kind], place: null };
    }
    case 'group-chat':
    case 'directory':
      return { kind, title: SHARE_KIND_NAMES[kind], label: SHARE_KIND_NAMES[kind], place: null };
  }
}

/** What asking needs: this tab's session, and the one request (secure-links-api.ts). */
export interface CardIO {
  ready: () => boolean;
  sessionServer: () => Promise<string | null>;
  preview: (link: LinkPointer) => Promise<PreviewOutcome>;
}

/** The card this reader may see for `link`, or null: a plain link, and nothing said about why. */
export async function cardForLink(io: CardIO, link: WorkspaceLink): Promise<WorkspaceCard | null> {
  if (!io.ready()) return null;
  if (link.server !== null) {
    // A token goes only to the server that issued it: another server would learn it.
    const here: string | null = await io.sessionServer();
    if (here === null || !sessionIsOnServer({ server_address: here }, link.server)) return null;
  }
  try {
    return cardOf(await io.preview(link.pointer));
  } catch {
    return null;
  }
}
