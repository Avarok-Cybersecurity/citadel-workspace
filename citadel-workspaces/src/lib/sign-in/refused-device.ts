/**
 * The server would not go on with this device's copy of an account.
 *
 * It answers before any password or key is looked at (the SDK's PreconnectRefused), and on
 * purpose reads the same whatever the reason. What a person meets it for: the account was
 * recovered on another device, which keeps that one alone, or it was removed from the server.
 * The words are the SDK's, pinned by the agent's test
 * (tests/a_leftover_copy_is_refused_without_a_key_prompt.rs).
 */
const SERVER_WORDS: string = 'The server refused this connect';

export const isRefusedDevice = (message: string): boolean => message.includes(SERVER_WORDS);

export const REFUSED_DEVICE_COPY: (username: string) => string = (username: string): string =>
  `The workspace did not accept this device for ${username}. Your password and key were not checked. ` +
  'This happens when the account was recovered on another device, or removed from the workspace.';

/** A sign-in this device cannot make, whatever is typed: the form offers another way in. */
export class RefusedDevice extends Error {
  constructor(username: string) {
    super(REFUSED_DEVICE_COPY(username.trim()));
    this.name = 'RefusedDevice';
  }
}
