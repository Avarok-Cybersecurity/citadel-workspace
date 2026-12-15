/**
 * Ways out of session and connection failures (RECOVERY-DESIGN.md §2.6 c). A slow reconnect waits
 * for the reconnect instead of reloading over it; a server that is down is retried instead of
 * sending the person to a sign-in that cannot fix it; an agent that is not there is installed.
 */
import type { DeclaredPlan } from '../route';
import { AGENT_GRACE_MS } from '@/lib/reconnect/agent-grace';

export const SESSION_SURFACES = {
  'session.agent-unreachable': { cause: 'environment', presentation: 'page', primary: { kind: 'wait', until: 'agent-online', deadlineMs: AGENT_GRACE_MS, then: { kind: 'install-agent', reason: 'missing' } }, alternatives: [{ kind: 'navigate', to: 'connect' }] },
  'session.reconnect-slow': { cause: 'environment', presentation: 'page', primary: { kind: 'wait', until: 'agent-reconnect', deadlineMs: 60_000, then: { kind: 'reload' } }, alternatives: [] },
  // The session is gone and nothing on this device can probe the server (connect-src 'self'; the
  // agent has no reachability request), so the way back is a sign-in, which itself tries the server.
  'session.server-unreachable': { cause: 'environment', presentation: 'page', primary: { kind: 'retry' }, alternatives: [{ kind: 'navigate', to: 'connect' }] },
  /** The person's network is down: wait for it, act by itself when it is back, then offer Try again. */
  'session.offline': { cause: 'environment', presentation: 'page', primary: { kind: 'wait', until: 'network-online', deadlineMs: 120_000, then: { kind: 'retry' } }, alternatives: [] },
  'session.workspace-timeout': { cause: 'ours', presentation: 'page', primary: { kind: 'retry' }, alternatives: [] },
  // The in-page agent could not sign a kept session in again: a server briefly away comes back on a
  // retry; a kept sign-in that has expired needs the password.
  'session.not-back': { cause: 'environment', presentation: 'page', primary: { kind: 'retry' }, alternatives: [{ kind: 'navigate', to: 'connect' }] },
  'session.agent-outdated': { cause: 'environment', presentation: 'page', primary: { kind: 'install-agent', reason: 'outdated' }, alternatives: [{ kind: 'retry' }] },
  'session.ended': { cause: 'policy', presentation: 'toast', primary: { kind: 'sign-in-again' }, alternatives: [] },
  'session.restore-failed': { cause: 'ours', presentation: 'toast', primary: { kind: 'sign-in-again' }, alternatives: [] },
  'session.takeover-failed': { cause: 'ours', presentation: 'toast', primary: { kind: 'sign-in-again' }, alternatives: [] },
  'session.messaging-unavailable': { cause: 'ours', presentation: 'toast', primary: { kind: 'reload' }, alternatives: [] },
  'session.setup-failed': { cause: 'ours', presentation: 'toast', primary: { kind: 'retry' }, alternatives: [] },
  // The installed agent did not take this browser's accounts: the in-page agent keeps running them,
  // so nothing is lost and nothing needs doing; the person is told why the agent is not in use.
  'session.handover-not-done': { cause: 'environment', presentation: 'toast', primary: { kind: 'acknowledge', why: 'informational' }, alternatives: [] },
  // What the browser's own agent did last cannot be read, so nothing is sent. Going on without it
  // costs something, so its button is the notice's own, beside what it costs (UnreadBrowserStoreNotice).
  'session.browser-store-unread': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [{ kind: 'reload' }] },
} as const satisfies Record<string, DeclaredPlan>;
