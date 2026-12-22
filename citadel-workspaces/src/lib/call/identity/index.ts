/** What the call's signal handling needs of the identity rules; see call-identity.ts. */
export { isNotThisCalls } from './signal-gate';
export { acceptIsTheCalls, standDownIfAnsweredElsewhere } from './answering-window';
export { heardPeerConnection } from './binding-agreement';
