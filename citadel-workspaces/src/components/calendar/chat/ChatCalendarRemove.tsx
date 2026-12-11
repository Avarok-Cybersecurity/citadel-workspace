/**
 * Taking the Calendar out of a chat, for whoever added it there or an admin (the kernel's rule,
 * which uninstall-choice.ts applies on the page): everyone in the chat loses it, so the choice
 * says so, in the chat's own words, and goes through the marketplace's confirmation
 * (UninstallConfirm), which has no default for the chat's saved events. Nobody else is offered it.
 * Cancelled, focus returns to the button; removed, the chat's view takes it (`onRemoved`).
 */
import { useEffect, useRef, useState } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { Button } from '@/components/ui/button';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { UninstallConfirm, type UninstallWords } from '@/components/citadel-apps/marketplace/UninstallConfirm';
import { uninstallChoice, type Uninstall } from '@/components/office/app-zone/boundary/uninstall-choice';
import type { AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';

type Removal = { kind: 'idle' } | { kind: 'confirming' } | { kind: 'busy' } | { kind: 'refused'; why: string; purge: boolean };

const CHAT_WORDS: UninstallWords = {
  question: 'Remove the Calendar from this chat?',
  go: 'Remove from chat',
  keep: 'Adding it to this chat again finds its events.',
  purge: 'Everyone’s events in this chat are deleted for good.',
};

interface ChatCalendarRemoveProps {
  env: Pick<AppZoneEnvironment, 'me' | 'managesApps' | 'data'>;
  install: AppInstall;
  onRemoved: () => void;
}

export function ChatCalendarRemove({ env, install, onRemoved }: ChatCalendarRemoveProps): JSX.Element | null {
  const [removal, setRemoval] = useState<Removal>({ kind: 'idle' });
  const start: React.RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  const cancelled: React.MutableRefObject<boolean> = useRef<boolean>(false);
  useEffect(() => {
    if (removal.kind !== 'idle' || !cancelled.current) return;
    cancelled.current = false;
    start.current?.focus();
  }, [removal.kind]);
  const uninstall: Uninstall | null = uninstallChoice(env, install);
  if (uninstall === null) return null;
  const remove = async (purge: boolean): Promise<void> => {
    setRemoval({ kind: 'busy' });
    const why: string | null = await uninstall(purge).catch((e: unknown): string => {
      console.error('[calendar] removing the Calendar from a chat failed', e);
      return 'it could not be removed; try again in a moment';
    });
    if (why === null) onRemoved(); else setRemoval({ kind: 'refused', why, purge });
  };
  return (
    <div className="flex flex-col items-end gap-2 px-[16px] pt-[8px]" data-testid="chat-calendar-remove">
      {removal.kind === 'confirming' || removal.kind === 'busy' ? (
        <div className="flex w-full flex-col gap-2">
          <p className="text-sm text-foreground">Everyone in this chat loses its Calendar, not only you.</p>
          <UninstallConfirm words={CHAT_WORDS} busy={removal.kind === 'busy'} onCancel={(): void => { cancelled.current = true; setRemoval({ kind: 'idle' }); }} onConfirm={(purge: boolean): void => { void remove(purge); }} />
        </div>
      ) : (
        <Button ref={start} variant="ghost" className="min-h-[44px] text-muted-foreground" onClick={(): void => setRemoval({ kind: 'confirming' })} data-testid="chat-calendar-remove-start">
          Remove from this chat
        </Button>
      )}
      {/* A live region from the start, so the refusal is read out when it appears. */}
      <div aria-live="assertive" className="w-full empty:hidden" data-testid="chat-calendar-remove-outcome">
        {removal.kind === 'refused' && (
          <RecoveryNotice recovery={recovery('calendar.chat-not-removed', { retry: async (): Promise<void> => remove(removal.purge) })} message={`The Calendar was not removed: ${removal.why}.`} />
        )}
      </div>
    </div>
  );
}
