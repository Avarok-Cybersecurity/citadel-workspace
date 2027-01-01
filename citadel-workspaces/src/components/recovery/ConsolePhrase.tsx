import { Trace } from '@/components/loading/Trace';
import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PHRASE_COPY, TASK_COPY } from '@/lib/recovery/copy';
import { RECOVERY_STEP_UP, regeneratePhrase } from '@/lib/recovery/console-ops';
import { newPhraseIfSafe, type NewPhrase, type PhraseRisk } from '@/lib/recovery/new-phrase-risk';
import { devicesAskedOver } from '@/lib/recovery/devices-asked';
import type { Send } from '@/lib/sign-in/key-answer';
import { keyFailureCopy } from '@/lib/sign-in/copy';
import type { AccountRef } from '@/lib/sign-in/types';
import { recordPhraseCheck } from '@/lib/recovery/phrase-unchecked';
import { errorLog } from '@/lib/debug-config';
import { NewPhraseRiskPanel } from './NewPhraseRiskPanel';
import { usePhraseOpener, type PhraseOpener } from './use-phrase-opener';
import { RecoveryPhrasePanel } from './RecoveryPhrasePanel';

/** The console's "Make a new recovery phrase": a warning, the server's new phrase, shown once and checked. */
export function ConsolePhrase({ send, account, serverAddress, onDone }: {
  send: Send;
  account: AccountRef;
  serverAddress: string;
  onDone: () => void;
}): JSX.Element {
  const [words, setWords] = useState<string[] | null>(null);
  const [risk, setRisk] = useState<PhraseRisk | null>(null);
  const opener: PhraseOpener = usePhraseOpener(risk !== null);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const finish = (checked: boolean): void => {
    recordPhraseCheck(account, checked)
      .catch((e: unknown): void => errorLog('Recovery', 'Could not remember whether the phrase was checked', e));
    onDone();
  };
  if (words !== null) return <RecoveryPhrasePanel words={words} account={account.username} server={serverAddress} onDone={finish} />;

  const run = (making: Promise<NewPhrase>): void => {
    setBusy(true);
    setError(null);
    making
      .then((made: NewPhrase): void => { if ('words' in made) setWords(made.words); else setRisk(made.risk); })
      .catch((e: unknown): void => setError(keyFailureCopy(e)))
      .finally((): void => setBusy(false));
  };
  const make = (): void => {
    opener.opened('console-phrase-make');
    run(newPhraseIfSafe(send, devicesAskedOver(send, account.cid), account.cid, RECOVERY_STEP_UP));
  };
  const makeAnyway = (): void => run(regeneratePhrase(send, account.cid, RECOVERY_STEP_UP).then((words: string[]): NewPhrase => ({ words })));
  return (
    <div className="space-y-4" data-testid="console-phrase">
      <h3 className="text-base font-semibold">{TASK_COPY.phrase.title}</h3>
      <p className="text-sm text-muted-foreground">{TASK_COPY.phrase.detail} {PHRASE_COPY.regenerateWarning}</p>
      {error !== null && <p role="alert" className="text-sm text-destructive-emphasis">{error}</p>}
      {risk !== null && <NewPhraseRiskPanel risk={risk} busy={busy} onMake={makeAnyway} onCancel={(): void => { opener.kept(); setRisk(null); }} />}
      {risk === null && <Button type="button" className="w-full min-h-[44px] gap-2" disabled={busy} onClick={make} data-testid="console-phrase-make">
        {busy ? <Trace className="h-4 w-4" label={null} /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
        {PHRASE_COPY.regenerate}
      </Button>}
    </div>
  );
}
