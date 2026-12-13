/**
 * The account manager's signed-out side: the page's saved accounts, then the agent's accounts that
 * no saved record names (signed out from a page, or never signed in in this browser), each with
 * sign-in and Remove. Remove is the shared flow (use-account-removal.ts).
 */
import { Clock } from 'lucide-react';
import type { SessionInformation, SignedOutSession } from 'citadel-workspace-client-ts';
import type { StoredSession } from '@/types/session-types';
import type { AgentAccount } from '@/lib/admission/account-servers';
import { sameAddress, sessionIsOnServer } from '@/lib/sessions/same-server';
import { isCurrentAccount } from '@/lib/sessions/account-display';
import type { TabIdentity } from '@/lib/tab-identity';
import { AccountRow } from '../AccountRows';
import { signedOutReasonFor } from '../signed-out/signed-out-match';
import type { AccountRemoval } from './use-account-removal';

interface SavedAccountRowsProps {
  saved: readonly StoredSession[];
  live: readonly SessionInformation[] | null;
  agent: readonly AgentAccount[];
  signedOut: readonly SignedOutSession[];
  me: TabIdentity | null;
  lastConnected: (timestamp?: number) => string;
  onSwitchLive: (session: SessionInformation) => void;
  onSignIn: (username: string, server: string) => void;
  removal: AccountRemoval;
}

export function SavedAccountRows({ saved, live, agent, signedOut, me, lastConnected, onSwitchLive, onSignIn, removal }: SavedAccountRowsProps): JSX.Element | null {
  const liveFor = (username: string, server: string): SessionInformation | undefined => live?.find((s) => s.username === username && sessionIsOnServer(s, server));
  const agentFor = (username: string, server: string): AgentAccount | undefined => agent.find((a) => a.username === username && a.server !== null && sameAddress(a.server, server));
  const unsaved: AgentAccount[] = agent.filter((a: AgentAccount): boolean => a.server !== null && liveFor(a.username, a.server) === undefined
    && !saved.some((s: StoredSession): boolean => s.username === a.username && sameAddress(s.serverAddress, a.server as string)));
  const count: number = saved.length + unsaved.length;
  if (count === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-muted-foreground flex items-center gap-2"><Clock className="h-4 w-4" />Saved accounts ({count})</h3>
      {saved.map((session: StoredSession) => {
        const liveSession: SessionInformation | undefined = liveFor(session.username, session.serverAddress);
        const cid: bigint | null = agentFor(session.username, session.serverAddress)?.cid ?? liveSession?.cid ?? session.cid ?? null;
        return (
          <AccountRow
            key={`${session.username}-${session.serverAddress}`}
            username={session.username}
            host={session.serverAddress}
            current={isCurrentAccount(me, { cid: session.cid, username: session.username })}
            live={liveSession !== undefined}
            lastConnected={session.lastConnected ? lastConnected(session.lastConnected) : null}
            signedOut={liveSession === undefined ? signedOutReasonFor(session, signedOut) : null}
            onSwitch={() => { if (liveSession) onSwitchLive(liveSession); else onSignIn(session.username, session.serverAddress); }}
            onDelete={() => removal.ask({ username: session.username, server: session.serverAddress, cid, signedIn: liveSession !== undefined, administers: session.administers === true })}
            removing={removal.isRemoving(session.username, session.serverAddress)}
          />
        );
      })}
      {unsaved.map((account: AgentAccount) => {
        const server: string = account.server as string;
        return (
          <AccountRow
            key={`agent-${account.cid.toString()}`}
            username={account.username}
            host={server}
            current={false}
            live={false}
            lastConnected={null}
            signedOut={null}
            onSwitch={() => onSignIn(account.username, server)}
            onDelete={() => removal.ask({ username: account.username, server, cid: account.cid, signedIn: false, administers: false })}
            removing={removal.isRemoving(account.username, server)}
          />
        );
      })}
    </div>
  );
}
