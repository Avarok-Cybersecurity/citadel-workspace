/**
 * One request this person could answer: who asked, for what and where, the note, and what the app
 * will be able to do. Approving installs it exactly as asked and then records the answer; a
 * request naming a permission this version does not know is approved only from a newer one.
 * Someone else may answer first: the server says how, and the list is read again.
 */
import { useState } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { Button } from '@/components/ui/button';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { ReadAsk } from '@/lib/citadel-apps/wire/apps-social-answer';
import { CAPABILITY_COPY } from '@/lib/citadel-apps/capability-copy';
import { couldSend } from '@/lib/citadel-apps/reads-and-sends';
import { askStateLine, UNKNOWN_CAPABILITY } from '@/lib/citadel-apps/ask-model';
import { listingOffer } from '@/lib/citadel-apps/listing-offer';
import { refusalCopy } from '@/lib/citadel-apps/refusal-copy';
import { answerInstallAsk, listInstallAsks, type InstallAsks } from '@/lib/workspace-service/apps-ask-operations';
import { installApp, type AppsFailure, type AppsResult, type AppsTransport } from '@/lib/workspace-service/apps-operations';

interface AskToAnswerProps {
  ask: ReadAsk;
  /** The listing it would be installed from; null when it is no longer listed here. */
  app: ListedApp | null;
  where: string;
  transport: AppsTransport;
  onInstalled: (install: AppInstall) => void;
  onAnswered: () => void;
}

type Step = { kind: 'idle' } | { kind: 'confirm' } | { kind: 'busy' } | { kind: 'refused'; refusal: AppsFailure };

export function AskToAnswer({ ask, app, where, transport, onInstalled, onAnswered }: AskToAnswerProps): JSX.Element {
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const open: boolean = ask.state === 'Open';
  const blocker: string | null = app === null ? 'This app is no longer listed here, so it cannot be installed from this request.'
    : ask.unknownCapabilities.length > 0 ? 'It asks for a permission this version doesn’t know, so it can be approved only from a newer version.' : null;

  const answered = (r: AppsResult<unknown>): void => {
    if (r.ok) { setStep({ kind: 'idle' }); onAnswered(); return; }
    setStep({ kind: 'refused', refusal: r.refusal });
    if (typeof r.refusal === 'object' && 'AlreadyAnswered' in r.refusal) onAnswered();
  };
  const approve = async (): Promise<void> => {
    if (app === null) return;
    setStep({ kind: 'busy' });
    // Read again first: an ask someone else answered meanwhile is not installed a second time.
    const now: AppsResult<InstallAsks> = await listInstallAsks(transport);
    const current: ReadAsk | undefined = now.ok ? now.value.toAnswer.find((a: ReadAsk) => a.id === ask.id) : undefined;
    if (!now.ok) { setStep({ kind: 'refused', refusal: now.refusal }); return; }
    if (current === undefined || current.state !== 'Open') {
      answered({ ok: false, refusal: current === undefined ? 'Unavailable' : { AlreadyAnswered: current.state } });
      if (current === undefined) onAnswered();
      return;
    }
    const m: ListedApp['manifest'] = app.manifest;
    const installed: AppsResult<AppInstall> = await installApp(transport, {
      appId: m.id, version: m.version, listing: listingOffer(app.listing), scope: ask.scope, granted: ask.capabilities,
      pinnedPublisherKey: m.publisher.mldsa65_public_key, injectRequirement: false, surfaces: null,
    });
    if (!installed.ok) { setStep({ kind: 'refused', refusal: installed.refusal }); return; }
    onInstalled(installed.value);
    answered(await answerInstallAsk(transport, ask.id, { Approve: { install_id: installed.value.id } }));
  };
  const decline = async (): Promise<void> => {
    setStep({ kind: 'busy' });
    answered(await answerInstallAsk(transport, ask.id, 'Decline'));
  };

  return (
    <li className="flex flex-col gap-[8px] rounded-lg border border-border bg-card p-[12px] text-card-foreground" data-testid="apps-ask-to-answer" data-ask-id={ask.id}>
      <p className="break-words font-medium text-foreground">{ask.app_name} <span className="text-sm font-normal text-muted-foreground">{ask.version}</span></p>
      <p className="break-words text-sm text-foreground">Asked by {ask.asked_by}</p>
      <p className="break-words text-sm text-foreground">For: {where}</p>
      {ask.note !== '' && <p className="whitespace-pre-wrap break-words border-l-2 border-border pl-[8px] text-sm text-foreground/80">{ask.note}</p>}
      <ul className="flex list-disc flex-col gap-[2px] pl-[20px] text-sm text-foreground/80" aria-label="It will be able to">
        {ask.capabilities.map((c) => <li key={c} className="break-words">{[CAPABILITY_COPY[c].detail ?? CAPABILITY_COPY[c].label, couldSend(c, ask.capabilities)].filter((s: string | null): s is string => s !== null).join(' ')}</li>)}
        {ask.unknownCapabilities.map((c: string) => <li key={c} className="break-words" data-testid="apps-ask-unknown-capability">{UNKNOWN_CAPABILITY}</li>)}
      </ul>
      <p className="text-sm text-muted-foreground" data-testid="apps-ask-state">{askStateLine(ask.state)}</p>
      {open && blocker !== null && <p className="break-words text-sm text-foreground">{blocker}</p>}
      {step.kind === 'refused' && <p role="status" className="break-words text-sm text-destructive-emphasis" data-testid="apps-ask-answer-refused">{refusalCopy(step.refusal)}</p>}
      {open && step.kind === 'confirm' && (
        <div className="flex flex-col gap-[8px]" data-testid="apps-ask-confirm">
          <p className="break-words text-sm text-foreground">Install {ask.app_name} as asked, allowed to do what is listed above?</p>
          <div className="flex flex-wrap gap-[8px]">
            <Button className="min-h-[44px]" onClick={(): void => { void approve(); }} data-testid="apps-ask-install">Install and approve</Button>
            <Button variant="outline" className="min-h-[44px]" onClick={(): void => setStep({ kind: 'idle' })}>Cancel</Button>
          </div>
        </div>
      )}
      {open && step.kind !== 'confirm' && (
        <div className="flex flex-wrap gap-[8px]">
          <Button className="min-h-[44px]" disabled={blocker !== null || step.kind === 'busy'} onClick={(): void => setStep({ kind: 'confirm' })} data-testid="apps-ask-approve">Approve</Button>
          <Button variant="outline" className="min-h-[44px]" disabled={step.kind === 'busy'} onClick={(): void => { void decline(); }} data-testid="apps-ask-decline">Decline</Button>
        </div>
      )}
    </li>
  );
}
