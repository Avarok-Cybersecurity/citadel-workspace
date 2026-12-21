import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InstallerDownload } from '@/components/agent-setup/ModalInstall';
import type { ConnectionAction, ProblemSignals } from '@/lib/connection-states/connection-states';

/** What the primary actions do; the dialog's owner supplies them, so this stays free of I/O. */
export interface PrimaryActionHandlers {
  retry: () => void;
  reload: () => void;
  /** Install `required` over `installed` (the update banner's one press). */
  update: (required: string, installed: string) => void;
  /** Resolves true once the link is on the clipboard. */
  copyLink: () => Promise<boolean>;
  /** The person's choice to run Citadel in this tab instead of the installed agent. */
  useBrowser: () => void;
}

/** 36px on a computer, 48px within thumb reach on a phone (px: the root font is 14px). */
export const PRIMARY_BUTTON: string =
  'h-[36px] w-full gap-2 text-[13px] font-semibold max-sm:h-[48px] max-sm:text-[15px]';

interface Props {
  action: ConnectionAction;
  signals: ProblemSignals;
  /** An attempt is in flight. Only the retry button shows it. */
  busy: boolean;
  handlers: PrimaryActionHandlers;
}

export const ConnectionPrimaryAction: React.FC<Props> = ({ action, signals, busy, handlers }) => {
  const [copied, setCopied] = useState<boolean>(false);
  switch (action.kind) {
    case 'retry':
      return (
        <Button className={PRIMARY_BUTTON} onClick={handlers.retry} disabled={busy} data-testid="connection-primary" data-busy={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {/* The one live region: "Reconnecting…" is announced once per attempt, nothing else ever. */}
          <span role="status">{busy ? action.busyLabel : action.label}</span>
        </Button>
      );
    case 'reload':
      return <Button className={PRIMARY_BUTTON} onClick={handlers.reload} data-testid="connection-primary">{action.label}</Button>;
    case 'download':
      // `no-agent-device` comes before `not-installed`, so a family is always known here.
      return signals.installer === undefined ? null : <InstallerDownload family={signals.installer} className={PRIMARY_BUTTON} />;
    case 'update': {
      const outdated: ProblemSignals['outdated'] = signals.outdated;
      if (outdated === null || outdated.kind !== 'agent-behind') return null;
      if (outdated.selfUpdate) {
        return (
          <Button className={PRIMARY_BUTTON} data-testid="connection-primary" onClick={(): void => handlers.update(outdated.required, outdated.installed)}>
            {action.selfLabel}
          </Button>
        );
      }
      return (
        <Button className={PRIMARY_BUTTON} asChild>
          <a href={outdated.downloadUrl} target="_blank" rel="noopener noreferrer" data-testid="connection-primary">{action.downloadLabel(outdated.required)}</a>
        </Button>
      );
    }
    case 'copy-link':
      return (
        <Button className={PRIMARY_BUTTON} data-testid="connection-primary"
          onClick={(): void => { void handlers.copyLink().then(setCopied); }}>
          <span role="status">{copied ? action.doneLabel : action.label}</span>
        </Button>
      );
  }
};
