/**
 * Showing the agent, on this page's connection, that the person has the account: with the token
 * an earlier join earned, which asks nobody, or with what the account signs in with. The answer
 * lasts as long as the connection, so a page asks once.
 */
import { debugLog } from '../debug-config';
import { browserAttach, joinWithProof, joinWithRememberedToken, type JoinProof } from './attach-session';

export interface SignInHere {
  /** True when this browser's token was enough; false when the person has to be asked. */
  quietly: (cid: bigint) => Promise<boolean>;
  /** Refused in words meant for the form that asked. */
  withProof: (cid: bigint, proof: JoinProof) => Promise<void>;
}

export const browserSignInHere: SignInHere = {
  quietly: async (cid: bigint): Promise<boolean> => {
    try {
      return await joinWithRememberedToken(browserAttach, cid);
    } catch (error: unknown) {
      debugLog('SignInHere', `the token for ${cid} could not be tried; the person is asked`, error);
      return false;
    }
  },
  withProof: async (cid: bigint, proof: JoinProof): Promise<void> => { await joinWithProof(browserAttach, cid, proof); },
};
