/** The words about turning notifications on, in one place for the question, the bell and the settings. */
export const TURN_ON: string = 'Turn on notifications';
export const NOT_NOW: string = 'Not now';

/** Turned on, with the last step left for a sign-in on this page. */
export const FINISHES_LATER: string = 'Not on yet. It finishes at your next sign-in.';
export const FINISH_NOW: string = 'Finish now';
export const SIGN_IN_WHY: string = 'Whoever gets these notifications knows when you have messages, so first confirm with what you sign in with.';

export const ASK: { readonly heading: string; readonly body: string } = {
  heading: 'Turn on notifications?',
  body: 'Without them, you only see new messages, calls and group invitations while you are looking at Citadel. Your browser will ask you to allow them.',
};

export const REMINDER: string = 'You missed something while Citadel was in the background. Turn on notifications to be told next time.';

/** Why there is no button, where the browser cannot be asked. */
export const CANNOT_ASK: Readonly<Record<'blocked' | 'home-screen' | 'ios-too-old' | 'unsupported', string>> = {
  blocked: 'Your browser is blocking notifications from Citadel, so it cannot ask you. To allow them:',
  'home-screen': 'On iPhone and iPad, notifications work only in the app added to your Home Screen.',
  'ios-too-old': 'Notifications need iOS or iPadOS 16.4 or later on this device.',
  unsupported: 'This browser shows no system notifications, so they appear in the bell only.',
};

export const HOME_SCREEN_STEPS: readonly string[] = [
  'In Safari, tap Share.',
  'Tap Add to Home Screen.',
  'Open Citadel from your Home Screen and turn on notifications there.',
];

const COME_BACK: string = 'Come back to this window.';

/** How to undo a block, in the words of the browser that holds it. Pure: the caller reads the user agent. */
export function unblockSteps(userAgent: string, installed: boolean): readonly string[] {
  if (/iPhone|iPad|iPod/.test(userAgent)) return ['Open the Settings app and tap Notifications.', 'Tap Citadel and turn on Allow Notifications.', 'Come back to Citadel.'];
  if (/Firefox\//.test(userAgent)) return ['Select the icon to the left of the address.', 'Beside Send notifications, remove Blocked.', COME_BACK];
  if (/Safari\//.test(userAgent) && !/Chrom(e|ium)\//.test(userAgent)) return ['In the Safari menu, choose Settings, then Websites, then Notifications.', 'Set this site to Allow.', COME_BACK];
  if (installed) return ['Open the menu at the top of this window and choose App info, then Settings.', 'Set Notifications to Allow.', COME_BACK];
  return ['Select the icon to the left of the address.', 'Set Notifications to Allow. They may be under Site settings or Permissions.', COME_BACK];
}

export const TURNED_ON: Readonly<Record<'subscribed' | 'waits-for-sign-in' | 'agent' | 'unavailable', string>> = {
  subscribed: 'You will be told on this device, even while Citadel is closed.',
  'waits-for-sign-in': 'You will be told while Citadel is open. Being told while it is closed starts at your next sign-in. To finish now, open Notifications on this device in Settings.',
  agent: 'You will be told on this device while Citadel is open in your browser.',
  unavailable: 'You will be told while Citadel is open. This device cannot be reached while it is closed.',
};
