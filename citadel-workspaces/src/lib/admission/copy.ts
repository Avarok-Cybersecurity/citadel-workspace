/** Every sentence the human-check UI says, in one place. */
export const ADMISSION_COPY: {
  readonly settingLabel: string;
  readonly settingHint: string;
  readonly confirmTitle: string;
  readonly confirmBody: string;
  readonly adminsOnly: string;
  readonly serverUnsupported: string;
  readonly required: string;
  readonly failed: string;
  readonly unavailable: string;
  readonly completeFirst: string;
  readonly signInAgain: string;
  readonly finishTitle: string;
  readonly finishBody: string;
  readonly workspaceLabel: string;
  readonly workspaceHint: (example: string) => string;
  readonly workspaceNeeded: string;
  readonly workspaceInvalid: (example: string) => string;
} = {
  settingLabel: 'Require a human check (Cloudflare Turnstile) to sign in',
  settingHint: 'Everyone signing in or creating an account here completes a quick check first, which stops automated password guessing.',
  confirmTitle: 'Require a human check to sign in?',
  confirmBody: "Members on older versions of the Citadel app won't be able to sign in until they update.",
  adminsOnly: 'Only workspace admins can change this.',
  serverUnsupported: "This workspace's server doesn't support this setting yet.",
  required: 'This workspace asks for a quick human check. Complete it, then try again.',
  failed: "That check didn't go through. Please try again",
  unavailable: "This workspace asks for a human check, but it couldn't be loaded. Check your connection and try again.",
  completeFirst: 'Complete the human check first.',
  signInAgain: 'Please sign in again',
  finishTitle: 'Finish signing in',
  finishBody: 'Your account is ready. This workspace asks for one more quick check before you sign in.',
  workspaceLabel: 'Workspace address',
  workspaceHint: (example: string): string => `The check is tied to your workspace. Enter its address, like ${example}.`,
  workspaceNeeded: 'Enter your workspace address so the human check can be tied to it.',
  workspaceInvalid: (example: string): string => `That isn't a workspace address. It looks like ${example}.`,
} as const;

/** Must match what the workspace server's siteverify expects for each form. */
export const ADMISSION_ACTION: { readonly signIn: 'sign-in'; readonly register: 'register'; readonly recover: 'recover' } =
  { signIn: 'sign-in', register: 'register', recover: 'recover' } as const;
