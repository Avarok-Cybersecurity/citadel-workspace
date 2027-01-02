/**
 * What an app that may open any public web site could carry there: every capability that reads
 * something of the workspace or of the other people in it, in the words of its own row. A request
 * can hold whatever the app has read, so the two together are more than either row says.
 * A Record over the closed `Capability` union, so a new capability does not compile until someone
 * has said whether it reads. What is the app's own, or typed into it by the person, is not here.
 */
import type { Capability } from 'citadel-workspace-client-ts';

/** The one capability whose sites nobody named beforehand. */
const ANY_SITE: Capability = 'net.host.public';

const READS: Record<Capability, string | null> = {
  'nodes.read': 'pages and what they contain',
  'md.edit': 'the documents it edits',
  documents: 'the documents it edits together in real time',
  'files.read': 'files stored in this workspace',
  'files.opened': 'the files you open in it',
  'storage.files': 'its own folder in this workspace’s files',
  'chat.read': 'messages in the page’s chat',
  'members.list': 'who is a member',
  'window.people': 'who else is in this window',
  'storage.scope': 'data shared by everyone it is installed for',
  'storage.node': 'its data on each page',
  'storage.node.authored': 'what each person posts on a page',
  'group.topic.subscribe': 'what is posted on its topics',
  'ihttp.serve': 'what other members’ apps ask of it',
  'ihttp.call': 'what other members’ apps answer',
  'ihttp.p2p.serve': 'what other members’ copies ask of it',
  'ihttp.p2p.call': 'what other members’ devices answer',
  'clipboard.read': 'your clipboard when you allow it',
  canvas: null, ui: null, events: null, navigate: null, log: null, random: null, clock: null,
  'ui.text': null, 'ui.conversation': null, 'nodes.write': null, 'files.write': null, 'chat.send': null,
  'storage.user': null, 'storage.blob': null, 'storage.local': null, 'clipboard.write': null, notifications: null,
  'net.host': null, 'net.host.private': null, 'net.host.public': null, 'net.server': null, 'citadel.session': null,
  'group.topic.publish': null,
};

/**
 * The sentence under `cap` where an app would hold `held`: for the public web beside anything that
 * reads, what it could send; null for every other capability, and where it reads nothing.
 */
export function couldSend(cap: Capability, held: readonly Capability[]): string | null {
  if (cap !== ANY_SITE) return null;
  const reads: string[] = held.map((c: Capability) => READS[c]).filter((r: string | null): r is string => r !== null);
  if (reads.length === 0) return null;
  const named: string = reads.length === 1 ? reads[0] : `${reads.slice(0, -1).join(', ')} and ${reads[reads.length - 1]}`;
  return `It can also read ${named}, and could send that to any site.`;
}
