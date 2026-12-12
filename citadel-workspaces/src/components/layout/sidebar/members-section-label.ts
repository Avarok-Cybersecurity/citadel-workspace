/**
 * What to call a list of people, in the sidebar and in the dialogs that show the same list.
 *
 * It called itself three different things depending on state the user cannot
 * see: "Workspace Members", "Connected Peers", or "<Entity> Members". The list
 * beneath it did not change — only the word did — so the same people were
 * "members" one moment and "peers" the next, and a first-time user was left to
 * work out whether those are two kinds of person.
 *
 * They are not. A person in this workspace is a MEMBER, wherever they are listed;
 * the page beside the list says which space it is for.
 */
export const MEMBERS_LABEL: string = 'Members';
