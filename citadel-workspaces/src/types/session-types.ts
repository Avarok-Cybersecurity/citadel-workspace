/**
 * Session types for managing persistent connections
 */

import { SessionSecuritySettings } from "@/lib/p2p-registration-service";

/**
 * Represents a stored session for auto-reconnection
 */
export interface StoredSession {
  username: string;
  serverAddress: string;
  fullName: string;
  lastConnected: number;
  cid?: bigint; // Store the CID for claiming orphaned sessions
  /** The role's name in the workspace's table, for the workspace switcher. Display only. */
  role?: string;
  /** Known to hold ManageRoles there: the switcher's administrator shield. */
  administers?: boolean;
  /** The workspace's own name, as last seen while signed in there: the first screen names the account's card by it. Display only. */
  workspaceName?: string;
  /**
   * This device was added to the account by another one, so the agent here holds a sign-in key of
   * its own for it. Signing out removes the record, and this with it: a password or a security
   * key is asked for again.
   */
  signsInWithDeviceKey?: boolean;
  sessionSecuritySettings: SessionSecuritySettings
}

/**
 * Collection of stored sessions
 */
export interface StoredSessions {
  sessions: StoredSession[];
  activeSessionIndex?: number;
}

/**
 * Connection info returned after successful connection
 */
export interface ConnectionInfo {
  cid: bigint;
  username: string;
  serverAddress: string;
  fullName: string;
}

/**
 * Key names for LocalDB storage
 */
export const SESSION_STORAGE_KEY: "citadel_sessions" = 'citadel_sessions';
export const ACTIVE_SESSION_KEY: "citadel_active_session" = 'citadel_active_session';
