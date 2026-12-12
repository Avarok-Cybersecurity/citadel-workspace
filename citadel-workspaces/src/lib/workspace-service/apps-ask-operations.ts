/**
 * Asks to install, over the apps transport: a member asks the people who could install an app
 * where they want it; those people list and answer what they were asked. The server reads the
 * app's name and capabilities from the signed listing and stamps who asked, so nothing here
 * says either. Each answer is matched to its request by the ask it names.
 */
import type { AskDecision, InstallScope, ListingOffer } from 'citadel-workspace-client-ts';
import type { ReadAsk } from '@/lib/citadel-apps/wire/apps-social-answer';
import { ask, type AppsResult, type AppsTransport, type Of } from './apps-operations';

export interface AskSent {
  ask: ReadAsk;
  /** How many members were sent it. */
  approvers: number;
}

export interface InstallAsks {
  /** What this person asked, newest first. */
  mine: ReadAsk[];
  /** What this person could install as asked, newest first. */
  toAnswer: ReadAsk[];
}

export const askToInstall = (t: AppsTransport, listing: ListingOffer, scope: InstallScope, note: string): Promise<AppsResult<AskSent>> =>
  ask(t, { AskToInstall: { listing, scope, note } }, 'ask-sent', (): boolean => true, (a: Of<'ask-sent'>): AskSent => ({ ask: a.ask, approvers: a.approvers }));

export const listInstallAsks = (t: AppsTransport): Promise<AppsResult<InstallAsks>> =>
  ask(t, 'ListInstallAsks', 'install-asks', (): boolean => true, (a: Of<'install-asks'>): InstallAsks => ({ mine: a.mine, toAnswer: a.toAnswer }));

export const answerInstallAsk = (t: AppsTransport, askId: string, decision: AskDecision): Promise<AppsResult<ReadAsk>> =>
  ask(t, { AnswerInstallAsk: { ask_id: askId, decision } }, 'ask-answered', (a: Of<'ask-answered'>): boolean => a.ask.id === askId, (a: Of<'ask-answered'>): ReadAsk => a.ask);
