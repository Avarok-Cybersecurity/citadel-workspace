/**
 * "Move it here instead" is a password Connect for a session another window holds. Agent 0.15.20
 * refuses it whenever a security key opened that session, with the same words as a wrong password
 * (connect.rs keeps them the same, so the form is no oracle for who is signed in). The form said
 * "That username and password did not match" to a person whose password was right. Here the page
 * already knows the session is open, so it says what is true in both cases.
 */
import { describe, it, expect } from 'vitest';
import { moveRefusal } from '../move-refusal';
import { NOT_JOINED_COPY } from '../not-joined-copy';

const AGENT_WORDS: Error = new Error('Authentication Error Something went wrong: Invalid username or password');

describe('a refused move', () => {
  it('does not claim the password was wrong', () => {
    expect(moveRefusal(AGENT_WORDS, true)).toBe(NOT_JOINED_COPY);
  });

  it('leaves the ordinary sign-in its own words', () => {
    expect(moveRefusal(AGENT_WORDS, false)).toBeNull();
  });

  it('leaves other failures their own words', () => {
    expect(moveRefusal(new Error('The connection was lost'), true)).toBeNull();
  });
});
