/**
 * The asks part of the kernel's apps handler (apps_asks.rs, apps/asks.rs), for the contract fake
 * (apps-kernel-fake.ts), its rules written out again here. Who could install an app as asked is
 * the kernel's long reckoning; here it is a set of usernames the test names (`approvers`). The
 * server stamps the asker and reads the name and capabilities from the listing; the first answer
 * stands and any later one is refused with how it was answered.
 */
import type { AppInstall, AppManifest, AppsRequest, InstallAsk, InstallScope } from 'citadel-workspace-client-ts';
import { namedMembers, scopeKindOf } from '@/lib/citadel-apps/chat-scope';

export interface AsksWorld {
  me: string;
  installs: AppInstall[];
}

type Find = (appId: string) => { manifest: AppManifest } | null;

const mayAskFor = (scope: InstallScope, asker: string): boolean => {
  if (typeof scope === 'object' && 'SelfOnly' in scope) return scope.SelfOnly === asker;
  if (typeof scope === 'object' && 'Users' in scope) return false;
  const kind: string = scopeKindOf(scope);
  return kind === 'group_chat' || kind === 'peer_chat' ? namedMembers(scope).includes(asker) : true;
};

export class FakeAsks {
  readonly asks: InstallAsk[] = [];
  /** Who could install whatever is asked; never the asker. */
  readonly approvers: Set<string> = new Set<string>();
  now: bigint = 5_000_000n;

  answer(request: AppsRequest, w: AsksWorld, find: Find, appOf: (listing: unknown) => string | null): unknown {
    if (request === 'ListInstallAsks') {
      const newest: InstallAsk[] = [...this.asks].reverse();
      return { InstallAsks: { mine: newest.filter((a) => a.asked_by === w.me), to_answer: newest.filter((a) => a.asked_by !== w.me && this.approvers.has(w.me)) } };
    }
    if (typeof request !== 'object') return undefined;
    if ('AskToInstall' in request) {
      const { listing, scope, note } = request.AskToInstall;
      const appId: string | null = appOf(listing);
      const found: ReturnType<Find> = appId === null ? null : find(appId);
      if (found === null) return { Refused: 'Unavailable' };
      if ([...note.trim()].length > 500) return { Refused: { Limit: 'the note is too long' } };
      if (!mayAskFor(scope, w.me) || !found.manifest.scopes.includes(scopeKindOf(scope))) return { Refused: 'ScopeNotSupported' };
      if (this.asks.some((a) => a.asked_by === w.me && a.app_id === found.manifest.id && a.state === 'Open' && JSON.stringify(a.scope) === JSON.stringify(scope))) return { Refused: { Limit: 'already asked' } };
      const approvers: number = [...this.approvers].filter((u) => u !== w.me).length;
      if (approvers === 0) return { Refused: 'NobodyCanApprove' };
      const ask: InstallAsk = {
        id: `ask-${this.asks.length + 1}`, app_id: found.manifest.id, app_name: found.manifest.name, version: found.manifest.version, scope,
        capabilities: found.manifest.capabilities.map((c) => c.cap), note: note.trim(), asked_by: w.me, asked_at_ms: this.now, state: 'Open',
      };
      this.asks.push(ask);
      return { AskSent: { ask, approvers } };
    }
    if ('AnswerInstallAsk' in request) {
      const { ask_id, decision } = request.AnswerInstallAsk;
      const at: number = this.asks.findIndex((a) => a.id === ask_id);
      if (at < 0 || !this.approvers.has(w.me) || this.asks[at].asked_by === w.me) return { Refused: 'Unavailable' };
      const ask: InstallAsk = this.asks[at];
      if (ask.state !== 'Open') return { Refused: { AlreadyAnswered: ask.state } };
      if (decision !== 'Decline' && !w.installs.some((i) => i.id === decision.Approve.install_id && i.app_id === ask.app_id)) return { Refused: 'Unavailable' };
      const state: InstallAsk['state'] = decision === 'Decline' ? { Declined: { by: w.me, at_ms: this.now } } : { Approved: { by: w.me, at_ms: this.now, install_id: decision.Approve.install_id } };
      this.asks[at] = { ...ask, state };
      return { AskAnswered: { ask: this.asks[at] } };
    }
    return undefined;
  }
}
