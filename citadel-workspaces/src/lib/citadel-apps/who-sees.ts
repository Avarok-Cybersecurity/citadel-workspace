/**
 * Who sees what in an installed app, in words made only from what the workspace holds: where the
 * app is installed (its scope) and what it was given (its capabilities, and the servers those
 * name). Never from what an app says of itself. Shown in the app's frame, on its page in the App
 * Store and before it is installed. Pure.
 */
import type { AppInstall, AppManifest, Capability, CapabilityRequest, InstallScope } from 'citadel-workspace-client-ts';
import { scopeKindOf } from './chat-scope';

/**
 * What a capability lets one person's use of the app put before others here: nothing (`no`), what
 * the app sends them (`sends`), or what it keeps where they can read it (`keeps`). A Record over
 * the closed union, so a new capability does not compile here until it is judged.
 */
const REACHES_OTHERS: Readonly<Record<Capability, 'no' | 'sends' | 'keeps'>> = {
  canvas: 'no', ui: 'no', events: 'no', navigate: 'no', log: 'no', random: 'no', clock: 'no', 'ui.conversation': 'no', 'ui.text': 'no', 'files.opened': 'no',
  'nodes.read': 'no', 'files.read': 'no', 'chat.read': 'no', 'members.list': 'no', 'window.people': 'no', 'clipboard.read': 'no', 'clipboard.write': 'no', notifications: 'no',
  'storage.user': 'no', 'storage.local': 'no', 'net.host': 'no', 'net.host.private': 'no', 'net.host.public': 'no', 'net.server': 'sends', 'citadel.session': 'no',
  'chat.send': 'sends', 'ihttp.serve': 'sends', 'ihttp.call': 'sends', 'ihttp.p2p.serve': 'sends', 'ihttp.p2p.call': 'sends', 'group.topic.subscribe': 'no', 'group.topic.publish': 'sends',
  'storage.scope': 'keeps', 'storage.node': 'keeps', 'storage.node.authored': 'keeps', 'storage.blob': 'keeps', 'storage.files': 'keeps',
  'nodes.write': 'keeps', 'md.edit': 'keeps', 'files.write': 'keeps', documents: 'keeps',
};

export interface SeenFacts {
  readonly held: readonly Capability[];
  /** The servers outside the workspace each person's own agent connects to for the app. */
  readonly servers: readonly string[];
}

/** From a release's manifest: all it may be given. */
export const factsOfManifest = (m: AppManifest): SeenFacts => factsOf(m, m.capabilities.map((c: CapabilityRequest): Capability => c.cap));

/** From an install: what it was given. */
export const factsOfInstall = (m: AppManifest, install: AppInstall): SeenFacts => factsOf(m, install.granted);

/** From what an install would be given. */
export function factsOf(m: AppManifest, held: readonly Capability[]): SeenFacts {
  const asked: CapabilityRequest[] = m.capabilities.filter((c: CapabilityRequest) => held.includes(c.cap) && (c.cap === 'citadel.session' || c.cap === 'net.host'));
  return { held, servers: [...new Set(asked.flatMap((c: CapabilityRequest): string[] => [...(c.servers ?? []), ...(c.hosts ?? [])]))] };
}

/** Whether nothing it was given puts what a person does in it before anyone else. */
export const keepsToEach = ({ held, servers }: SeenFacts): boolean => servers.length === 0 && held.every((c: Capability): boolean => REACHES_OTHERS[c] === 'no');

const listed = (names: readonly string[]): string => (names.length <= 2 ? names.join(' and ') : `${names[0]} and ${names.length - 1} other servers`);

/** What each person sees, whoever may open it. */
export function eachSees({ held, servers }: SeenFacts): string {
  const reach: Set<string> = new Set(held.map((c: Capability) => REACHES_OTHERS[c]));
  if (reach.has('keeps')) return 'What is kept in it is shared with everyone who can open it.';
  const own: string = servers.length === 0
    ? 'Each person sees their own, never yours.'
    : `Each person has their own connection to ${listed(servers)}. The workspace never shows them yours.`;
  return reach.has('sends') ? `${own} Others get only what is sent to them in it.` : own;
}

const OPENED_BY: Readonly<Record<ReturnType<typeof scopeKindOf>, string>> = {
  self: 'Only you can open this app here.',
  workspace: 'Everyone in this workspace can open this app.',
  node: 'Everyone who can open this space can open this app.',
  node_tree: 'Everyone who can open this space can open this app.',
  users: 'Only the people it was added for can open this app.',
  group_chat: 'Everyone in this chat can open this app.',
  peer_chat: 'The two of you can open this app.',
};

/** The line in the app's frame. */
export function frameLine(scope: InstallScope, facts: SeenFacts): string {
  const kind: ReturnType<typeof scopeKindOf> = scopeKindOf(scope);
  return kind === 'self' ? OPENED_BY.self : `${OPENED_BY[kind]} ${eachSees(facts)}`;
}
