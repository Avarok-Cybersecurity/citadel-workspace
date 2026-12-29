/**
 * Whose say-so turning VPN on needs (03 §3.7, 10 §10.7), from the facts the agent records and
 * reads back in the view: the workspace's servers once per workspace, a person's connection once
 * per person. The page never records consent itself; agreeing is the agent's `VpnAct`. Pure.
 */
import type { VpnAction, VpnOfferedServer, VpnRecords, VpnServerChoice, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';

export type ConsentSubject = { kind: 'workspace'; workspace: string } | PersonSubject;

/** A person as their row shows them: agreeing names the identity and the records it showed. */
export interface PersonSubject { kind: 'person'; cid: bigint; name: string; identity: string; records: VpnRecords }

function personOf(s: VpnOfferedServer): PersonSubject | null {
  return s.identity === undefined ? null : { kind: 'person', cid: s.cid, name: s.label, identity: s.identity, records: s.records };
}

const fromWorkspace = (s: VpnOfferedServer): boolean => s.source === 'Workspace';

/** The consent `next` still needs before it may be saved; null when none (or when it turns VPN off). */
export function consentDue(view: VpnView, next: VpnSettings, workspace: string): ConsentSubject | null {
  if (!next.enabled) return null;
  const choice: VpnServerChoice = next.server;
  if (typeof choice === 'object' && 'Person' in choice) {
    const person: VpnOfferedServer | undefined = view.offered.find((s: VpnOfferedServer): boolean => s.cid === choice.Person.cid && !fromWorkspace(s));
    // A person no longer offered is refused by the agent itself; there is no one to name.
    return person === undefined || person.agreed ? null : personOf(person);
  }
  if (view.workspace_agreed || !view.offered.some(fromWorkspace)) return null;
  return { kind: 'workspace', workspace };
}

export function agreeAction(subject: ConsentSubject): VpnAction {
  return subject.kind === 'workspace' ? 'AgreeWorkspace' : { AgreePerson: { cid: subject.cid, identity: subject.identity, records: subject.records } };
}

/**
 * Servers the workspace added after this account agreed (11, threat 3): announced once, and never
 * picked, until acknowledged. Before the first agreement the consent covers the whole list.
 */
export function serversToAnnounce(view: VpnView): readonly VpnOfferedServer[] {
  if (!view.workspace_agreed) return [];
  return view.offered.filter((s: VpnOfferedServer): boolean => fromWorkspace(s) && s.new_since_agreed);
}

/** The consents this account has given and may take back (the agent's WithdrawWorkspace / WithdrawPerson). */
export function consentsGiven(view: VpnView, workspace: string): readonly ConsentSubject[] {
  const people: ConsentSubject[] = view.offered
    .filter((s: VpnOfferedServer): boolean => !fromWorkspace(s) && s.agreed)
    .map(personOf)
    .filter((s: PersonSubject | null): s is PersonSubject => s !== null);
  return view.workspace_agreed ? [{ kind: 'workspace', workspace }, ...people] : people;
}

export function withdrawAction(subject: ConsentSubject): VpnAction {
  return subject.kind === 'workspace' ? 'WithdrawWorkspace' : { WithdrawPerson: { cid: subject.cid } };
}
