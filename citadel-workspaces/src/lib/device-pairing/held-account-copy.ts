/** What a device that already holds an account is told before one is added to it by another device. */
export const HELD_ACCOUNT_COPY = {
  reading: 'Checking the accounts on this device…',
  question: 'Has the account you want to add ever been on this device?',
  detail: 'Also answer yes if it was signed out here, or if this device was removed from the account.',
  listed: 'Accounts this device still holds:',
  same: 'Yes, it has',
  another: 'No, never',
  stopped:
    "For now, an account can't be added again to a device it was on. If this device was removed from the account, " +
    'leave it as it is until the next update, and use another device. Otherwise, go back and sign in here with your ' +
    'password or security key.',
  back: 'Back',
} as const;
