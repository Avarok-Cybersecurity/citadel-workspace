/** Every word the device pairing screens say, in one place. */
import type { PairingStop } from './flow-common';
import { SIGN_IN_WITH_DEVICE } from './entry-copy';

export const PAIRING_COPY = {
  addTitle: 'Add a device',
  handoverButton: 'Make another device the primary',
  handoverTitle: 'Make another device the primary',
  addIntro: 'On the new device, choose "Sign in with another device", then point this camera at the code it shows.',
  cameraLabel: 'Camera view for scanning the code',
  cameraStarting: 'Starting the camera…',
  cameraUnavailable: 'The camera is not available here. Paste the code instead.',
  pasteToggle: 'Paste the code instead',
  pasteLabel: 'The code from the new device',
  pasteSubmit: 'Use this code',
  pasteNotACode: 'That is not a device code. Copy the whole code from the new device.',
  reading: 'Reading the new device\'s request…',
  compareQuestion: 'Do these six digits match the other screen?',
  compareNote: 'Only approve if both screens show the same digits.',
  asking: (label: string): string => `The device calls itself "${label}".`,
  signsInWindow: (app: string): string => `This signs in a window for ${app}. It doesn't add a device.`,
  match: 'Match',
  noMatch: 'Doesn\'t match',
  signInWhy: 'The new device gets your account, so first confirm with what you sign in with.',
  signInWhyWindow: 'This window gets access to your account, so first confirm with what you sign in with.',
  signInConfirm: 'Confirm',
  signInBack: 'Back to the digits',
  sealing: 'Approving…',
  approved: 'Approved. Finish on the new device. If you\'ve ever made a new recovery phrase, some files may not open there.',
  handoverWait: 'Waiting for the new device to finish…',
  handoverWaitNote: 'This device keeps your identity until the new device proves it has taken it over.',
  handedOver: 'Done. The other device is now the primary; this one stays signed in as a certified device.',
  handoverKeptTitle: 'This device still holds your identity',
  tryAgain: 'Try again',
  close: 'Close',
  cancel: 'Cancel',

  joinTitle: SIGN_IN_WITH_DEVICE,
  joinLabel: 'Name this device',
  joinLabelHint: 'Your other devices show this name.',
  joinStart: 'Show my code',
  joinStarting: 'Preparing a code…',
  joinScan: 'On a device that is already signed in, open Settings, then Security, then Add a device, and scan this code.',
  joinQrLabel: 'Code for your other device to scan',
  joinCopyText: 'Copy the code as text',
  joinCopy: 'Copy',
  joinCopied: 'Copied',
  joinWaitingScan: 'Waiting for your other device…',
  joinWaitingGrant: 'Waiting for your other device to approve…',
  joinSigningIn: 'Signing in…',
  joinBack: 'Sign in with a password instead',

  devicesTitle: 'Your devices',
  devicesIntro: 'Each device signs in with its own key. The primary device holds your identity and approves or removes the others.',
  primaryHere: 'This is your primary device.',
  signInWindowHere: 'This window is signed in for one app. It is not one of your devices.',
  certifiedHere: 'This device was approved by your primary device. Only the primary can add or remove devices.',
  revokedHere: 'This device was removed from your account.',
  noOtherDevices: 'No other devices yet.',
  revoke: 'Remove',
  revokeTitle: (label: string): string => `Remove "${label}"?`,
  revokeBody: 'It will no longer be able to sign in, and your contacts will refuse it from their next connection. If you\'ve ever made a new recovery phrase, some files may not open on your other devices: before you remove it, save copies of the files stored from it.',
  revoked: 'Removed',
  revokedNotPublished: (why: string): string => `Removed here. Your server has not taken the change yet (${why}); contacts still learn it from your next connection.`,
  listFailed: 'Your devices could not be loaded.',

  lastDeviceTitle: 'This is your only device',
  lastDevice: 'Losing every device you sign in with loses your identity. You would have to start over, and your contacts would see that your key changed. Add a second device to keep it safe.',
  handoverWarning: 'The new device becomes the only one that holds your identity. If you lose it and every other device, your identity is lost and your contacts will see that your key changed.',
} as const;

/** Why a handover ended with the root still here: the new device's word never came, or did not hold. */
export const KEPT_COPY = {
  expired: 'The new device did not finish in time, so this device keeps your identity. Start again on both devices.',
  other: 'The handover did not finish, so this device keeps your identity. Start again on both devices.',
} as const;

/** Signing in again with this device's own key (device-key-sign-in.ts). */
export const DEVICE_KEY_COPY = {
  signingIn: (username: string, server: string): string => `Signing in to ${server} as ${username}…`,
  refused: 'This device can no longer sign in to this account by itself. If it was removed from the account, leave it as it is until the next update, and use another device. Otherwise, sign in with your password or security key.',
  failed: (why: string): string => `This device could not sign in by itself: ${why}. Try again, or sign in below.`,
  finishing: 'Signing in…',
} as const;

export const STOP_COPY: Record<PairingStop, string> = {
  'codes-differ': 'The digits did not match, so nothing was approved. Start again on both devices.',
  cancelled: 'Cancelled.',
  expired: 'This code has expired or was already used. Show a new code on the new device.',
  'not-a-pairing-code': 'That is not a device code.',
  'other-workspace': 'That code comes from a different website. Open the same website on both devices, then show a new code.',
  'already-used': 'This code was already used. Show a new code on the new device.',
  busy: 'Too many attempts right now. Wait a minute and try again.',
  'too-large': 'The request was too large to pass on. Start again on both devices.',
  unreachable: 'The connection was lost. Check it, then start again on both devices.',
  refused: 'The code could not be passed between your devices. Start again on both devices.',
  'no-drop-box': 'This website cannot connect two devices. On the new device, sign in with your password or security key instead.',
  agent: 'The device could not be added.',
  'policy-needs-key': 'Your account signs in with a password and a security key together, so a device cannot be added this way. To add one, change how you sign in under Settings, Security first.',
  'account-already-here': 'This device already holds an account with that username, so it cannot be added again. If this device was removed from the account, leave it as it is until the next update. Otherwise, go back and sign in with your password or security key.',
  'proof-refused': 'The new device could not prove it took over your identity, so this device keeps it. Start again on both devices.',
  'signed-in-elsewhere': 'This device was added, but your account is signed in on another device right now, and only one device can be signed in at a time. Sign out on the other device, then sign in here.',
};
