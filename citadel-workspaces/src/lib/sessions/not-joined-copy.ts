/**
 * Said when an agent before 0.15.21 would not let a password open an account that another window
 * holds. Those agents compared the password with the one that opened the session, and refused
 * where a security key opened it: the password may well be right, so this does not say it is wrong.
 */
export const NOT_JOINED_COPY: string =
  'That password could not be used to open the account in this window. If it is right, the account was opened with a ' +
  'security key: sign out in the window where it is open, then sign in here.';
