/**
 * The invitation to volunteer: its words, its picture, and who it is for. Volunteer Mode itself
 * -- the setting, its store and its own copy -- is lib/volunteer and components/settings; nothing
 * here holds a second copy of it.
 */
import { VOLUNTEER_COPY } from '@/lib/volunteer/copy';

export const VOLUNTEER_FEATURE_ID: string = 'volunteer-mode';

/** Only a member whose agent can forward, and who is not volunteering already, is asked. */
export function volunteerInviteDue(facts: { readonly canVolunteer: boolean; readonly enabled: boolean }): boolean {
  return facts.canVolunteer && !facts.enabled;
}

/** Rendered by scripts/new-features-gif/render-volunteer-gif.mjs; served from public/, so never on the landing path. */
export const VOLUNTEER_INVITE_IMAGE = {
  animated: '/new-features/volunteer-network.gif',
  still: '/new-features/volunteer-network-still.gif',
  width: 560,
  height: 300,
  alt: 'Alice and Charlie cannot reach each other directly, so their traffic crowds through the workspace server. '
    + 'Bob turns on Volunteer Mode and a green heart appears: locked packets now pass from Alice through Bob to Charlie, '
    + 'sealed so Bob cannot open them, and the server’s load meter drops from red to green. '
    + 'Then Alice and Charlie volunteer too, and all four are linked in green.',
} as const;

export const VOLUNTEER_INVITE_COPY = {
  slideName: 'Help your workspace connect',
  lead: 'When two members cannot reach each other directly (a strict firewall, a hotel network), their connection goes '
    + 'through the workspace server. With Volunteer Mode on, your device can carry it instead and take that load off the server.',
  sealed: 'Everything is end-to-end encrypted: what you carry is sealed for its sender and its recipient, so your device '
    + 'cannot read it. They will see that you are helping, and you will see whom you help.',
  familiar: 'Every message already crosses machines nobody in the conversation owns (a traceroute lists them). '
    + 'Volunteering makes a member of your own workspace one of those hops.',
  toggle: `Turn on ${VOLUNTEER_COPY.title}`,
  toggleHint: 'Off unless you turn it on. Set its limits or stop at any time in Settings.',
} as const;
