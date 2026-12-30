/**
 * What the harness's agent and server hold back, by the page's URL, for check-app-place.mjs:
 * `identity=locked` (the agent refuses the app's session until the identity is unlocked, here or
 * elsewhere), `load=held` (the app's release is not answered) and `load=fail` (its first load fails).
 */
import type { AgentAnswer, IdentityPort } from '@/lib/sign-in-with-citadel/ports';
import type { AppsTransport } from '@/lib/workspace-service/apps-operations';
import type { AgentLink, Json } from '@/lib/citadel-apps/runtime/agent-link';

export const PASSWORD: string = 'correct horse';
const ID_FP: string = '3forj6ftckvpoy2r';

export interface Scene {
  readonly identity: IdentityPort;
  readonly link: (agent: AgentLink) => AgentLink;
  readonly transport: (server: AppsTransport) => AppsTransport;
  /** Another window of this person unlocks the identity. */
  readonly unlockElsewhere: () => void;
}

export function sceneOf(params: URLSearchParams): Scene {
  let locked: boolean = params.get('identity') === 'locked';
  let failures: number = params.get('load') === 'fail' ? 1 : 0;
  const held: boolean = params.get('load') === 'held';
  const refused: AgentAnswer = { ok: false, reason: 'unexpected_answer', message: 'the harness holds one identity' };
  return {
    identity: {
      status: async (): Promise<AgentAnswer> => ({ ok: true, outcome: { Status: { state: locked ? { Locked: { id_fp: ID_FP } } : { Unlocked: { id_fp: ID_FP } } } } }),
      unlock: async (password: string): Promise<AgentAnswer> => {
        if (password !== PASSWORD) return { ok: false, reason: 'wrong_password', message: 'wrong password' };
        locked = false;
        return { ok: true, outcome: { Unlocked: { id_fp: ID_FP } } };
      },
      create: async (): Promise<AgentAnswer> => refused,
      exportPhrase: async (): Promise<AgentAnswer> => refused,
    },
    link: (agent: AgentLink): AgentLink => {
      const heard: Set<(message: unknown) => void> = new Set<(message: unknown) => void>();
      return {
        newRequestId: agent.newRequestId,
        listen: (handler: (message: unknown) => void): (() => void) => {
          heard.add(handler);
          const stop: () => void = agent.listen(handler);
          return (): void => { heard.delete(handler); stop(); };
        },
        send: async (request: Record<string, unknown>): Promise<void> => {
          if (!locked || !('AppSessionOpen' in request)) return agent.send(request);
          const b: Json = request.AppSessionOpen as Json;
          setTimeout((): void => {
            for (const l of [...heard]) l({ AppSessionFailure: { cid: b.cid, request_id: b.request_id, install_id: b.install_id, reason: 'identity_locked' } });
          }, 0);
        },
      };
    },
    transport: (server: AppsTransport): AppsTransport => ({
      request: (r, isOurs) => {
        if (held) return new Promise<never>((): void => undefined);
        if (failures > 0) {
          failures--;
          return Promise.reject(new Error('the harness server did not answer'));
        }
        return server.request(r, isOurs);
      },
    }),
    unlockElsewhere: (): void => { locked = false; },
  };
}
