/**
 * What a phone or a browser would show for a wake of the chosen kind from the chosen person,
 * rendered by the same core the service worker renders with (public/wake-seal/wake-display.js).
 */
import { useState, type ChangeEvent } from 'react';
import { BellRing } from 'lucide-react';
import { NativeSelect } from '@/components/calendar/NativeSelect';
import type { RenderedWake, WakeDisplayCore, WakeKind } from '@/lib/push/wake-display';
import { KIND_LABEL } from './WakeKindRules';
import type { WakePerson } from './WakeSenderRules';

/** Stands in for a sender when the workspace's roster has nobody else in it. */
const SOMEONE: WakePerson = { id: '', name: 'A colleague' };

interface PreviewProps {
  core: WakeDisplayCore;
  /** What the worker reads now, so the preview shows what it would. */
  rules: unknown;
  people: readonly WakePerson[];
  account: string;
  server: string;
}

export function WakePreview({ core, rules, people, account, server }: PreviewProps): JSX.Element {
  const [kind, setKind] = useState<WakeKind>('Basic');
  const [senderId, setSenderId] = useState<string>(people[0]?.id ?? SOMEONE.id);
  const sender: WakePerson = people.find((p: WakePerson) => p.id === senderId) ?? people[0] ?? SOMEONE;
  const shown: RenderedWake = core.render({ kind, sender: sender.id, senderName: sender.name, account, server }, rules);

  return (
    <div className="space-y-2" data-testid="wake-preview">
      <h5 className="text-sm font-medium text-foreground">Preview</h5>
      <div className="flex flex-wrap gap-2">
        <NativeSelect className="min-w-0 flex-1 basis-40" aria-label="Kind of notification to preview" value={kind} onChange={(e: ChangeEvent<HTMLSelectElement>): void => { const k: WakeKind | undefined = core.KINDS.find((c: WakeKind) => c === e.target.value); if (k) setKind(k); }} data-testid="wake-preview-kind">
          {core.KINDS.map((k: WakeKind) => <option key={k} value={k}>{KIND_LABEL[k].name}</option>)}
        </NativeSelect>
        {people.length > 0 && (
          <NativeSelect className="min-w-0 flex-1 basis-40" aria-label="Who it is from" value={sender.id} onChange={(e: ChangeEvent<HTMLSelectElement>): void => setSenderId(e.target.value)} data-testid="wake-preview-sender">
            {people.map((p: WakePerson) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        )}
      </div>
      <figure aria-label="How the notification would look" className="flex items-start gap-3 rounded-lg border border-border bg-background p-3 shadow-sm" data-testid="wake-preview-card">
        <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-primary-accent" aria-hidden="true" />
        <figcaption className="min-w-0 space-y-0.5" aria-live="polite">
          <p className="break-words text-sm font-semibold text-foreground" data-testid="wake-preview-title">{shown.title}</p>
          <p className="break-words text-sm text-muted-foreground" data-testid="wake-preview-body">{shown.body}</p>
          {shown.requireInteraction && <p className="text-xs text-muted-foreground" data-testid="wake-preview-lasting">Stays until dismissed · marks the app&rsquo;s icon</p>}
        </figcaption>
      </figure>
    </div>
  );
}
