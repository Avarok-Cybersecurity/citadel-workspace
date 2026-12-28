import React, { useId, useSyncExternalStore } from 'react';
import { CircleArrowUp, Download, Laptop, RefreshCw, Settings2, ShieldAlert, Unplug, type LucideIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { HowToInstall, ModalAdvancedSetup } from '@/components/agent-setup/ModalInstall';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import type { AgentPlatform } from '@/lib/agent-download';
import type { ConnectionIcon, ConnectionStateEntry, ConnectionTone, ProblemSignals } from '@/lib/connection-states/connection-states';
import { staleCopyWarning } from '@/lib/mobile-onboarding/claim-guard-words';
import { browserCopyAge } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { ConnectionDisclosure, TechnicalDetails } from './ConnectionDisclosure';
import { IfItKeepsHappening } from './IfItKeepsHappening';
import { ConnectionPrimaryAction, type PrimaryActionHandlers } from './ConnectionPrimaryAction';

const ICONS: Readonly<Record<ConnectionIcon, LucideIcon>> = {
  unplug: Unplug, download: Download, update: CircleArrowUp, shield: ShieldAlert, restart: RefreshCw, computer: Laptop,
};

/** Not an alarm: a neutral icon on the surface colour; an available fix in the accent; a setting to change in warning. */
const TONES: Readonly<Record<ConnectionTone, string>> = {
  neutral: 'text-muted-foreground', accent: 'text-primary-accent', warning: 'text-warning-emphasis',
};

/** A choice, not the fix: text weight, a 24px target on a computer and 44px on a phone. */
const OTHER_OPTION: string = 'inline-flex min-h-[24px] items-center text-[13px] font-medium text-foreground underline-offset-2 hover:underline max-sm:min-h-[44px] max-sm:text-[14px]';

/**
 * On a computer a 400px card, left-aligned, centred on the page. Below `sm` a bottom sheet: full
 * width, rounded top, a handle, everything centred and the button within thumb reach.
 */
const SHEET: string = [
  'gap-0 p-6 sm:max-w-[400px] rounded-[11px]',
  'max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:w-full max-sm:max-w-none',
  'max-sm:rounded-none max-sm:rounded-t-[20px] max-sm:border-x-0 max-sm:border-b-0 max-sm:px-5 max-sm:pt-3',
  'max-sm:pb-[calc(32px+env(safe-area-inset-bottom,0px))] max-sm:text-center',
  'max-sm:data-[state=open]:slide-in-from-left-0 max-sm:data-[state=open]:slide-in-from-top-0 max-sm:data-[state=open]:slide-in-from-bottom-full max-sm:data-[state=open]:zoom-in-100',
  'max-sm:data-[state=closed]:slide-out-to-left-0 max-sm:data-[state=closed]:slide-out-to-top-0 max-sm:data-[state=closed]:slide-out-to-bottom-full max-sm:data-[state=closed]:zoom-out-100',
].join(' ');

export interface ConnectionStateDialogProps {
  open: boolean;
  onClose: () => void;
  entry: ConnectionStateEntry;
  signals: ProblemSignals;
  candidates: readonly AgentPlatform[];
  busy: boolean;
  handlers: PrimaryActionHandlers;
  /** Technical details' "Send a report", given the button that asked. */
  onReport: (opener: HTMLElement) => void;
}

export const ConnectionStateDialog: React.FC<ConnectionStateDialogProps> = ({ open, onClose, entry, signals, candidates, busy, handlers, onReport }) => {
  const Icon: LucideIcon = ICONS[entry.icon];
  const details: string | null = entry.details(signals);
  const family: ProblemSignals['installer'] = signals.installer;
  // Beside the take-over button (recoverAgent.useBrowser): what taking over from an old copy would cost (claim-guard.ts).
  const staleCopy: string | null = staleCopyWarning(useSyncExternalStore(browserCopyAge.subscribe, browserCopyAge.get));
  const cost: string = useId();
  const before: string = useId();
  return (
    <Dialog open={open} onOpenChange={(next: boolean): void => { if (!next) onClose(); }}>
      <DialogContent className={SHEET} data-testid="connection-retry-modal" data-state-kind={entry.kind}>
        <div className="flex flex-col items-start max-sm:items-center">
          <div className="mb-4 h-1 w-9 rounded-full bg-muted sm:hidden" aria-hidden="true" />
          <div className={`flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full bg-muted max-sm:h-[44px] max-sm:w-[44px] ${TONES[entry.tone]}`}
            data-testid="connection-icon" aria-hidden="true">
            <Icon className="h-5 w-5" />
          </div>
          <DialogTitle className="mb-1.5 mt-4 text-[16px] font-semibold leading-6 max-sm:mt-3.5 max-sm:text-[18px]">{entry.title}</DialogTitle>
          <DialogDescription className="text-[13px] leading-[19px] text-muted-foreground max-sm:text-[14px] max-sm:leading-5">
            {entry.sentence(signals)}
          </DialogDescription>
          {entry.path !== null && (
            <p className="mt-3.5 inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-muted px-2.5 py-2 text-[12px] font-medium leading-4" data-testid="connection-path">
              <Settings2 className="h-[14px] w-[14px] text-muted-foreground" aria-hidden="true" />
              {entry.path.map((step: string, i: number) => (
                <React.Fragment key={step}>
                  {i > 0 && <span className="text-muted-foreground" aria-hidden="true">›</span>}
                  <span>{step}</span>
                </React.Fragment>
              ))}
            </p>
          )}
          <div className="mt-5 w-full" data-testid="connection-actions">
            <ConnectionPrimaryAction action={entry.primary} signals={signals} busy={busy} handlers={handlers} />
          </div>
          <div className="mt-3 flex w-full flex-col items-start gap-0.5 max-sm:items-center">
            {details !== null && <TechnicalDetails text={details} onReport={onReport} />}
            {entry.howToInstall && family !== undefined && (
              <ConnectionDisclosure label={AGENT_SETUP_COPY.modal.howToInstall} testId="connection-how-to-install-toggle">
                <HowToInstall family={family} />
              </ConnectionDisclosure>
            )}
            {entry.collapsed !== undefined && (
              <ConnectionDisclosure label={entry.collapsed.disclosure} testId="connection-other-options">
                {entry.collapsed.first !== undefined && <p id={before} className="mb-1.5 text-[12px] leading-[17px] text-foreground">{entry.collapsed.first}</p>}
                <button type="button" className={OTHER_OPTION} onClick={handlers.useBrowser} aria-describedby={entry.collapsed.first === undefined ? cost : `${before} ${cost}`} data-testid="connection-use-browser">{entry.collapsed.label}</button>
                <div id={cost} className="space-y-1.5 text-[12px] leading-[17px]">
                  <p className="text-muted-foreground">{entry.collapsed.consequence}</p>
                  {staleCopy !== null && <p role="note" className="text-warning-emphasis" data-testid="connection-stale-copy">{staleCopy}</p>}
                </div>
              </ConnectionDisclosure>
            )}
            {entry.advanced !== 'none' && (
              <ConnectionDisclosure label={AGENT_SETUP_COPY.advanced.toggle} testId="agent-setup-advanced-toggle">
                <ModalAdvancedSetup candidates={candidates} family={family} adds={entry.advanced} />
              </ConnectionDisclosure>
            )}
          </div>
          {entry.askForHelp === true && (
            <p className="mt-2.5 text-[13px] leading-[19px] text-muted-foreground max-sm:text-[14px]"><IfItKeepsHappening onReport={onReport} /></p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
