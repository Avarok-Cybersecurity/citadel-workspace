/** The words of lending this computer's connection to others (10 §10.12). */
import type { VpnCannotLend, VpnOfferEnd, VpnOfferRefusal, VpnOfferState } from 'citadel-internal-service-wasm-client';
import type { NewlyLetIn, OfferChoices, OfferPerson, OfferSpace } from './offer';
import type { OfferReach } from './offer-reach';
import { BLOCKED_COPY } from './copy';

export const OFFER_COPY = {
  title: "Share this computer's connection",
  what: (workspace: string): string => `People you choose in ${workspace} can use this computer as their VPN server. Their traffic leaves from your internet connection, under your address.`,
  who: 'Who may use it',
  everybody: (workspace: string): string => `Everybody in ${workspace} who may use VPN`,
  chosen: 'Only these',
  people: 'People',
  nobodyKnown: 'You are not connected to anybody in this workspace yet. Connect with a person first.',
  chooseFirst: 'Choose who may use it to turn this on.',
  unknown: 'Someone no longer in your contacts',
  unknownSpace: 'A space you can no longer see',
  protected: 'They cannot reach other devices on your network, and cannot send mail through your connection.',
  reach: 'Some people may reach this computer only through a relay, or not at all. That depends on their network and yours.',
  limits: 'How much of your connection they may use',
  total: 'All together, Mbit/s',
  perPerson: 'Each person, Mbit/s',
  saveLimits: 'Save limits',
  speedInvalid: 'Enter a speed above 0 Mbit/s.',
  perPersonAboveTotal: 'One person cannot get more than all together.',
  allow: 'Allow…',
  tryAgain: 'Try again',
  notSaved: 'This was not saved',
  readFailed: 'Whether you share this connection could not be read.',
} as const;

/** The name with the username, which nobody else in the workspace can have. */
export const personLine = (p: OfferPerson): string => (p.name === p.username ? p.name : `${p.name} (${p.username})`);

function list(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** 03 §3.7, "Offering to be someone's server". */
export function offerConsent(whom: NewlyLetIn, workspace: string): { title: string; body: string; confirm: string } {
  const chosen = (of: OfferChoices): string => list([...of.people.map(personLine), ...of.spaces.map((s: OfferSpace): string => `the people of ${s.label}, also those who join it later`)]);
  const who: string = whom.kind === 'everybody' ? `everybody in ${workspace} who may use VPN, also people who join later,` : chosen(whom);
  return {
    title: whom.kind === 'everybody' ? 'Share your connection with everybody?' : 'Share your connection?',
    body: `Traffic from ${who} will leave from your internet connection, under your address. You may be held responsible for it.`,
    confirm: 'Share it',
  };
}

const CANNOT: Readonly<Record<VpnCannotLend, string>> = {
  NotOnThisSystem: 'For now only a computer with Linux can share its connection.',
  NotInstalledThisWay: 'This needs the installed Citadel package (.deb).',
  NeedsUpdate: 'VPN support on this computer needs updating first.',
  NotAllowed: BLOCKED_COPY.needsHelper,
  AnotherPersons: BLOCKED_COPY.helperInUse,
  AlreadyShared: 'Another account on this computer shares its connection already.',
  NoUplink: 'This computer has no IPv4 connection to the internet right now.',
  FirewallForbids: 'A firewall on this computer forbids it.',
  Overlap: "This computer's networks leave no addresses free for it.",
  Failed: "This computer's network settings could not be changed.",
  Unrestored: 'An earlier change to this computer\'s network could not be undone yet. Try again soon.',
  WorkspaceTooOld: "Your workspace's server is too old for this. Ask your workspace admin to update it.",
  HelperGone: 'VPN support on this computer stopped.',
};

export const cannotLendSentence = (why: VpnCannotLend): string => CANNOT[why];

function endedSentence(why: VpnOfferEnd): string {
  if (typeof why === 'object') return `Nobody can use it any more. ${CANNOT[why.CannotLend]}`;
  return why === 'ComputerSlept'
    ? 'This computer slept, so nobody can use its connection any more.'
    : "Citadel could not check that this is your workspace's server, so nobody can use your connection.";
}

const REACH: Readonly<Record<OfferReach, string>> = { directly: ' directly', relayed: ' through a relay' };

/** Who uses it now, and how they reach it where the agent has said. */
export type OfferUser = OfferPerson & { reach: OfferReach | null };
const userLine = (user: OfferUser): string => `${personLine(user)}${user.reach === null ? '' : REACH[user.reach]}`;

/** How it stands, as one sentence. */
export function offerSentence(state: VpnOfferState, usedBy: readonly OfferUser[]): string {
  if (typeof state === 'object') return endedSentence(state.Ended.because);
  if (state === 'Off') return 'Off. Nobody uses your connection.';
  return usedBy.length === 0 ? 'On. Nobody is using it right now.' : `On. Using it now: ${list(usedBy.map(userLine))}.`;
}

export function offerRefusalSentence(reason: VpnOfferRefusal): string {
  if (typeof reason === 'object') {
    if ('CannotLend' in reason) return CANNOT[reason.CannotLend];
    if ('TooManyPeople' in reason) return `Choose at most ${reason.TooManyPeople.max} people.`;
    if ('TooManyRooms' in reason) return `Choose at most ${reason.TooManyRooms.max} spaces.`;
    return `At most ${reason.TooManyPorts.max} ports can be closed.`;
  }
  switch (reason) {
    case 'NotBuilt': return BLOCKED_COPY.notBuilt;
    case 'NotYourSession': return 'This window is not signed in to that account. Reload it to continue.';
    case 'NobodyChosen': return OFFER_COPY.chooseFirst;
    case 'BadLimits': return OFFER_COPY.perPersonAboveTotal;
    case 'BadRecords': return 'Records are kept from 1 to 365 days, in at least 1 MB.';
    case 'Unavailable': return 'This could not be saved right now. Try again in a moment.';
  }
}
