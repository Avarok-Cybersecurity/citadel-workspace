/**
 * What the first screen says while an earlier tunnel's kill switch blocks this computer and nobody
 * is signed in. No account and no server is named. The command to turn the VPN off is the agent's
 * own (VpnBlock.turn_off_command), never written here.
 */
import { holdWords } from './duration';

export const BLOCK_COPY = {
  title: "The VPN is blocking this computer's internet",
  why: 'It was on when its connection was lost, and Citadel keeps the internet blocked until it is back or you end it.',
  ends: (seconds: number): string => `Blocking ends by itself in about ${holdWords(Math.max(1, Math.ceil(seconds / 60)) * 60)}.`,
  unanswered: "Your workspace has not answered since then, so signing in may not work until you end it.",
  end: 'End blocking',
  ending: 'Ending…',
  then: 'Your traffic then goes out without the VPN.',
  ended: 'Blocking has ended and the VPN is off.',
  mayComeBack: "VPN is off, but that couldn't be saved. It may turn on again after a restart.",
  userNotChecked: "This page can end blocking only where Citadel checks which user of this computer is asking. It doesn't on this computer, so blocking stays on.",
  inUse: "An account signed in on this computer is using the VPN. Turn it off in that account's Settings, under VPN.",
  helperSilent: 'VPN support is not answering, so blocking may still be on.',
  noAnswer: 'Citadel did not answer, so blocking may still be on.',
  wayOut: { before: 'To end it, search your apps for "Turn off Citadel VPN", or run ', after: ' in a terminal.' },
} as const;
