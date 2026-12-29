/**
 * Asking the people who could install an app to install it: where it is wanted, what it will be
 * able to do (the signed manifest's words, as consent would show them), and an optional note.
 * The server decides who is asked and sends each of them a request in their Scratchpad; the
 * answer comes back to the asker's Scratchpad the same way.
 */
import { useState } from 'react';
import type { InstallScope } from 'citadel-workspace-client-ts';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import { CAPABILITY_COPY } from '@/lib/citadel-apps/capability-copy';
import { askableScopes, ASK_NOTE_CHARS, scopeKey } from '@/lib/citadel-apps/ask-model';
import { reviewLength } from '@/lib/citadel-apps/reviews-model';
import { scopeSentence } from '@/lib/citadel-apps/scope-sentence';
import { listingOffer } from '@/lib/citadel-apps/listing-offer';
import { appLinkUrl } from '@/lib/citadel-apps/app-link';
import { refusalCopy } from '@/lib/citadel-apps/refusal-copy';
import { adminAskAbout } from '@/lib/citadel-apps/refused-install';
import { appsSurface } from '@/lib/recovery-route/surfaces/apps';
import { askToInstall, type AskSent } from '@/lib/workspace-service/apps-ask-operations';
import type { AppsFailure, AppsResult, AppsTransport } from '@/lib/workspace-service/apps-operations';
import { AppsRefusalNotice } from './AppsRefusalNotice';
import type { MarketplaceViewer } from './marketplace-types';

interface AskToInstallProps {
  app: ListedApp;
  transport: AppsTransport;
  viewer: MarketplaceViewer;
  /** The place already chosen, when one can ask for it; null to start at the nearest. */
  wanted: InstallScope | null;
  onDone: () => void;
}

type Sending = { kind: 'form' } | { kind: 'sending' } | { kind: 'sent'; approvers: number } | { kind: 'refused'; refusal: AppsFailure };

export function AskToInstall({ app, transport, viewer, wanted, onDone }: AskToInstallProps): JSX.Element {
  const m: ListedApp['manifest'] = app.manifest;
  const places: InstallScope[] = askableScopes(m.scopes, viewer.me, viewer.nodeId);
  const [where, setWhere] = useState<InstallScope | null>(places.find((p: InstallScope): boolean => wanted !== null && scopeKey(p) === scopeKey(wanted)) ?? places[0] ?? null);
  const [note, setNote] = useState<string>('');
  const [sending, setSending] = useState<Sending>({ kind: 'form' });
  const length: number = reviewLength(note);
  const sentence = (scope: InstallScope): string => scopeSentence(scope, viewer.reach(scope), viewer.nodeName);

  const send = async (): Promise<AppsResult<AskSent>> => {
    if (where === null) throw new Error('there is nowhere to ask for');
    setSending({ kind: 'sending' });
    const r: AppsResult<AskSent> = await askToInstall(transport, listingOffer(app.listing), where, note);
    setSending(r.ok ? { kind: 'sent', approvers: r.value.approvers } : { kind: 'refused', refusal: r.refusal });
    return r;
  };

  if (sending.kind === 'sent') {
    return (
      <section className="flex flex-col gap-[12px]" data-testid="apps-ask-sent">
        <p role="status" className="break-words text-foreground">
          Asked {sending.approvers === 1 ? '1 person' : `${sending.approvers} people`} who can install {m.name}. Their answer will appear in your Scratchpad.
        </p>
        <Button variant="outline" className="min-h-[44px] self-start" onClick={onDone}>Done</Button>
      </section>
    );
  }
  if (sending.kind === 'refused' && where !== null) {
    return (
      <AppsRefusalNotice
        testId="apps-ask-refused" surface={appsSurface(sending.refusal)} forManagers={null}
        message={`Nobody was asked. ${refusalCopy(sending.refusal)}${typeof sending.refusal === 'object' && 'Limit' in sending.refusal ? ' You can have 5 requests open at once and send one a minute, and not the same one twice.' : ''}`}
        binding={{
          retry: async (): Promise<void> => { if (!(await send()).ok) throw new Error('Nobody was asked this time either.'); },
          focus: (): void => setSending({ kind: 'form' }), dismiss: onDone,
          askAbout: adminAskAbout({ appName: m.name, version: m.version, where: sentence(where), link: appLinkUrl(viewer.origin, { appId: m.id, nodeId: viewer.nodeId, version: m.version, server: viewer.serverAddress }), copy: refusalCopy(sending.refusal) }),
        }}
      />
    );
  }
  return (
    <form className="flex flex-col gap-[16px]" data-testid="apps-ask" aria-labelledby="apps-ask-title" onSubmit={(e: React.FormEvent<HTMLFormElement>): void => { e.preventDefault(); void send(); }}>
      <h3 id="apps-ask-title" className="break-words text-lg font-semibold text-foreground">Ask for {m.name}</h3>
      <fieldset className="flex flex-col gap-[4px]">
        <legend className="mb-[4px] text-sm font-medium text-foreground">Where it is wanted</legend>
        {places.map((scope: InstallScope) => (
          <label key={scopeKey(scope)} className="flex min-h-[44px] items-center gap-[12px] text-sm text-foreground">
            <input type="radio" name="apps-ask-where" className="h-[20px] w-[20px] accent-primary" checked={where !== null && scopeKey(where) === scopeKey(scope)} onChange={(): void => setWhere(scope)} data-testid="apps-ask-where" />
            <span className="break-words">{sentence(scope)}</span>
          </label>
        ))}
      </fieldset>
      <div>
        <h4 className="mb-[4px] text-sm font-medium text-foreground">It will be able to</h4>
        <ul className="flex list-disc flex-col gap-[4px] pl-[20px] text-sm text-foreground/80">
          {m.capabilities.map((c: ListedApp['manifest']['capabilities'][number]) => <li key={c.cap} className="break-words">{CAPABILITY_COPY[c.cap].label}</li>)}
        </ul>
      </div>
      <label htmlFor="apps-ask-note" className="text-sm text-foreground">A note for them (optional)</label>
      <Textarea id="apps-ask-note" value={note} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>): void => setNote(e.target.value)} aria-describedby="apps-ask-count" data-testid="apps-ask-note" />
      <p id="apps-ask-count" className={`text-xs ${length > ASK_NOTE_CHARS ? 'text-destructive-emphasis' : 'text-muted-foreground'}`}>
        {length > ASK_NOTE_CHARS ? `${length - ASK_NOTE_CHARS} characters too long` : `${length} of ${ASK_NOTE_CHARS} characters`}
      </p>
      <div className="flex flex-wrap gap-[8px]">
        <Button type="submit" className="min-h-[44px]" disabled={where === null || length > ASK_NOTE_CHARS || sending.kind === 'sending'} data-testid="apps-ask-send">Send request</Button>
        <Button type="button" variant="outline" className="min-h-[44px]" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
