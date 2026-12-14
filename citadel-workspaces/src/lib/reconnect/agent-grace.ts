/**
 * How long the page waits for an agent before it says, in the connection dialog, that it cannot
 * reach one (owner, 2026-12-14: "20s everywhere SSOT"). The one number for both waits:
 *
 * - a loss of an agent the page was connected to: nothing, then the "Reconnecting…" pill, then the
 *   dialog at this mark (agent-restart.ts);
 * - the first screen, before any agent has answered: the card's silhouette, then its one quiet
 *   line, then the dialog at this mark (components/first-screen/first-screen-wait.ts).
 *
 * Its own module so a test can move it and watch both waits move with it
 * (components/first-screen/__tests__/one-grace-for-the-first-screen-and-the-pill.test.tsx).
 */
export const AGENT_GRACE_MS: number = 20_000;
