/**
 * Centralized timeout and interval constants.
 * Extracted from magic numbers scattered across the codebase.
 */

export const TIMEOUT: { readonly SERVER_REQUEST_MS: 5000; readonly DISCONNECT_REQUEST_MS: 30000; readonly FILE_PICKER_MS: 120000; readonly LOCALDB_REQUEST_MS: 5000; readonly GET_SELECTED_USER_MS: 2000; readonly P2P_CONNECT_REQUEST_MS: 30000; readonly P2P_ACCEPT_REQUEST_MS: 10000; readonly P2P_DISCONNECT_MS: 10000; readonly P2P_MESSAGE_MS: 500; readonly SEARCH_DEBOUNCE_MS: 300; readonly SESSION_MANAGEMENT_MS: 3000; readonly CLAIM_SESSION_MS: 10000; readonly PEER_REGISTER_MS: 10000; readonly PERMISSION_FETCH_MS: 10000; readonly PEER_LIST_MS: 35000; readonly FILE_SEND_MS: 30000; readonly FILE_DOWNLOAD_MS: 60000; readonly OUTBOUND_ACK_MS: 30000; readonly CHECKSTATE_MS: 3000; readonly SW_ACTIVATION_MS: 3000; readonly SW_TAKEOVER_MS: 60000; readonly SW_INSTALL_MS: 30000; readonly SW_UPDATE_CHECK_MS: 30000; readonly SW_DOWNLOAD_STALL_MS: 30000; readonly SW_DOWNLOAD_OFFLINE_MS: 3000; readonly SW_INSTALL_UNCOUNTED_MS: 300000; readonly SW_ASK_AGAIN_EVERY_MS: 15000; readonly SW_ASK_AGAIN_FOR_MS: 600000; readonly CID_REPORT_WINDOW_MS: 5000; readonly ACCOUNT_LINK_SIGN_IN_MS: 8000; readonly AGENT_UPDATE_REQUEST_MS: 10000; readonly AGENT_UPDATE_CHECK_MS: 600000; readonly AGENT_FILE_ACTION_MS: 10000; readonly NETWORK_PATH_REQUEST_MS: 5000; readonly TURN_TEST_REQUEST_MS: 90000; readonly OPERATOR_STATS_MS: 40000; readonly ACCOUNT_REMOVAL_DEREGISTER_MS: 35000; readonly ACCOUNT_REMOVAL_LOCAL_MS: 10000; readonly ADMIN_PROMPT_MS: 300000; readonly VPN_OFF_MS: 30000; readonly VPN_REQUEST_MS: 10000; } = {
  /** Default timeout for server requests (WebSocket round-trip) */
  SERVER_REQUEST_MS: 5000,
  /** Timeout for disconnect requests (may involve cleanup) */
  DISCONNECT_REQUEST_MS: 30000,
  /** Timeout for file picker dialog */
  FILE_PICKER_MS: 120000,
  /** Timeout for LocalDB (IndexedDB) operations */
  LOCALDB_REQUEST_MS: 5000,
  /** Timeout for getSelectedUser() tab context lookup */
  GET_SELECTED_USER_MS: 2000,
  /** Timeout for P2P connection establishment */
  P2P_CONNECT_REQUEST_MS: 30000,
  /** Timeout for P2P accept request */
  P2P_ACCEPT_REQUEST_MS: 10000,
  /** Timeout for P2P disconnect */
  P2P_DISCONNECT_MS: 10000,
  /** Timeout for P2P message send acknowledgment */
  P2P_MESSAGE_MS: 500,
  /** Debounce timeout for search input */
  SEARCH_DEBOUNCE_MS: 300,
  /** Timeout for session management operations (SetOrphanMode) */
  SESSION_MANAGEMENT_MS: 3000,
  /** Timeout for ClaimSession / DisconnectOrphan */
  CLAIM_SESSION_MS: 10000,
  /** Timeout for peer registration operations */
  PEER_REGISTER_MS: 10000,
  /** Timeout for permission fetch operations */
  PERMISSION_FETCH_MS: 10000,
  /**
   * Timeout for peer list operations.
   *
   * Must exceed the agent's own PEER_LIST_TIMEOUT, which is 30s
   * (citadel-internal-service .../requests/peer/mod.rs). It was 6000, chosen
   * against a 5s wrapper that no longer exists — so under load the browser
   * declared discovery failed while the service was still legitimately working,
   * and the late answer arrived with no listener.
   *
   * Longer than the thing it waits on, not shorter: giving up first turns a
   * slow answer into a wrong one.
   */
  PEER_LIST_MS: 35000,
  /** Timeout for file send requests */
  FILE_SEND_MS: 30000,
  /** Timeout for file download requests */
  FILE_DOWNLOAD_MS: 60000,
  /** Timeout for outbound ACK from leader */
  OUTBOUND_ACK_MS: 30000,
  /** Timeout for CheckState (peer readiness check) */
  CHECKSTATE_MS: 3000,
  /** Opening a saved file with the computer's app, or showing it in its folder: a local spawn, answered in well under a second. */
  AGENT_FILE_ACTION_MS: 10000,
  /** The network path dialog's requests (GetNetworkTopology, PinPath, UnpinPath): answered from the agent's own memory. */
  NETWORK_PATH_REQUEST_MS: 5000,
  /**
   * Test connection (TestTurnServer): the agent fetches the server's credentials (its 3s answer bound,
   * kernel/workspace_relays/mod.rs) and then allocates on each URL in turn, at most 10s each
   * (workspace_relays/probe.rs), and a server holds at most 8 URLs: 83s at worst, so 90s.
   */
  TURN_TEST_REQUEST_MS: 90000,
  /**
   * The operator dashboard (OperatorStats): the agent's own bound on the control plane's answer is
   * 30s (operator_key.rs), and "Fetch new" asks every workspace in that time; 40s covers both.
   */
  OPERATOR_STATS_MS: 40000,
  /**
   * Removing an account: how long the server is asked to delete it. Past the agent's own 30s bound on
   * a deregistration (requests/deregister.rs), so the agent's answer, refused or timed out, arrives
   * before this does and the session is never signed out while its deletion is still in flight.
   */
  ACCOUNT_REMOVAL_DEREGISTER_MS: 35000,
  /** Removing an account: how long the agent has to delete it from its own store. */
  ACCOUNT_REMOVAL_LOCAL_MS: 10000,

  /**
   * How long the crashed screen's button waits for an installed service worker to take control
   * after SKIP_WAITING, before reloading anyway. Short on purpose: a reload that misses the
   * update beats a button that appears to hang.
   */
  SW_ACTIVATION_MS: 3000,
  /**
   * The same wait where the update banner shows it. A request made in the instant of the hand-over
   * starts the old worker again, and Chromium then waits until it has been idle for 30 s.
   */
  SW_TAKEOVER_MS: 60000,
  /** How long the crashed screen's button gives the whole update, whose progress it cannot show. */
  SW_INSTALL_MS: 30000,
  /** How long the site has to answer whether there is a newer service worker (update()). */
  SW_UPDATE_CHECK_MS: 30000,
  /**
   * How long an update's download may go without a single new byte before it is called stalled.
   * The download as a whole has no limit: steady and slow is not failed (follow-install.ts).
   */
  SW_DOWNLOAD_STALL_MS: 30000,
  /** The same while the browser says it is offline: long enough for a phone to change networks. */
  SW_DOWNLOAD_OFFLINE_MS: 3000,
  /**
   * The same where no byte is counted (a worker that counts none, or one storing what it has
   * downloaded): silence says nothing there. Five minutes is when Chrome ends a worker's install
   * itself, so a worker still installing past it is not going to finish.
   */
  SW_INSTALL_UNCOUNTED_MS: 300000,
  /** After an update lost its line: how often the site is asked whether it is back. */
  SW_ASK_AGAIN_EVERY_MS: 15000,
  /** And for how long; after that, only when the browser says it is online, or at a press. */
  SW_ASK_AGAIN_FOR_MS: 600000,
  /**
   * How long the leader waits for every tab to answer a cid-report request
   * before treating a silent one as gone (follower-session-claims). A live
   * tab answers in milliseconds; one dropped by mistake re-registers on its
   * next cid-update or report.
   */
  CID_REPORT_WINDOW_MS: 5000,
  /**
   * How long an account link (the menu bar's row, a native notice) waits for an agent it has not
   * yet REACHED before opening sign-in with its username; once reached, the session list is
   * waited for (open-account-link.ts). 2.5 s was shorter than a new tab's start on a running
   * agent, so a signed-in account was shown sign-in (owner report, 2026-12-22). 8 s is past a
   * slow start; an unanswered permission prompt still reaches sign-in.
   */
  ACCOUNT_LINK_SIGN_IN_MS: 8000,
  /** An agent updater request that answers from what it holds (status, settings, install) */
  AGENT_UPDATE_REQUEST_MS: 10000,
  /** "Check now": the agent answers after reading the release and downloading and verifying it */
  AGENT_UPDATE_CHECK_MS: 600000,
  /** The system's password prompt, which an administrator has to come and answer */
  ADMIN_PROMPT_MS: 300000,
  /** Turning the VPN off waits for its helper to put the network settings back, about 18 s at worst. */
  VPN_OFF_MS: 30000,
  /** What the agent asks a VPN helper that may be silent. */
  VPN_REQUEST_MS: 10000,
} as const;

export const INTERVAL: { readonly HEALTH_CHECK_MS: 30000; readonly HEARTBEAT_MS: 2000; readonly LEADER_ELECTION_MS: 3000; readonly LEADER_TIMEOUT_MS: 5000; readonly LEADER_CHALLENGE_MS: 1000; readonly CLEANUP_MS: 60000; readonly REQUEST_TRACKING_MS: 300000; readonly PERMISSION_CACHE_MS: 60000; readonly DEPLOYED_VERSION_MS: 600000; readonly STALE_HIDDEN_RELOAD_MS: 60000; readonly AUTO_UPDATE_IDLE_MS: 900000; readonly AUTO_UPDATE_REPORT_MS: 30000; } = {
  /** Health check polling interval */
  HEALTH_CHECK_MS: 30000,
  /** WebSocket heartbeat/keep-alive interval */
  HEARTBEAT_MS: 2000,
  /** Leader election broadcast interval */
  LEADER_ELECTION_MS: 3000,
  /** Leader heartbeat timeout (declare leader dead) */
  LEADER_TIMEOUT_MS: 5000,
  /**
   * How long a challenger waits for a live, older leader to answer before it leads. A leader
   * in a background tab sends heartbeats about once a minute, but answers a challenge at once.
   */
  LEADER_CHALLENGE_MS: 1000,
  /** Periodic cleanup interval (stale requests, etc.) */
  CLEANUP_MS: 60000,
  /** Request tracking expiry interval */
  REQUEST_TRACKING_MS: 300000,
  /** Permission cache TTL */
  PERMISSION_CACHE_MS: 60000,
  /**
   * How often an open page asks `/version.json` whether a new build is out.
   * Tab focus and coming online also check, so this only bounds how long a page
   * left in the foreground can run a superseded build: ten minutes of a
   * ~50-byte, uncached request per open tab.
   */
  DEPLOYED_VERSION_MS: 600000,
  /**
   * How long a tab running a superseded build must have been hidden before it reloads by
   * itself (stale-auto-reload.ts): long enough that nobody is in the middle of using it.
   */
  STALE_HIDDEN_RELOAD_MS: 60000,
  /**
   * How long nobody may have used any window of the app before a downloaded agent update installs
   * by itself (agent-update/idle-install.ts). Installing restarts the agent and signs every account
   * out, so this is set past the pauses of someone still at work -- reading a long document or
   * thread, a short break -- and in line with the 10-15 minutes desktops wait before locking an
   * idle screen. Calls, transfers, unsent messages and unsaved edits hold it whatever the time.
   */
  AUTO_UPDATE_IDLE_MS: 900000,
  /** How often each window tells the others when it was last used and whether it is busy. */
  AUTO_UPDATE_REPORT_MS: 30000,
} as const;

export const POLLING: { readonly P2P_REGISTRATION_INTERVAL_MS: 30000; readonly SERVER_POLL_INTERVAL_MS: 60000; readonly OUTGOING_REQUESTS_INTERVAL_MS: 300000; readonly GET_SESSIONS_POLL_INTERVAL_MS: 5000; } = {
  /** P2P registration polling interval */
  P2P_REGISTRATION_INTERVAL_MS: 30000,
  /** Server auto-reconnect polling interval */
  SERVER_POLL_INTERVAL_MS: 60000,
  /** Outgoing request check interval */
  OUTGOING_REQUESTS_INTERVAL_MS: 300000,
  /** GetSessions polling interval for peer connection state sync (fallback consistency) */
  GET_SESSIONS_POLL_INTERVAL_MS: 5000,
} as const;

// NETWORK.WORKSPACE_SERVER_PORT (12349) was removed: it was the address resolver's default port
// while the address field assumed 12400, so the same typed address compared as two servers. The
// one default is DEFAULT_WORKSPACE_PORT in workspace-address.ts.
