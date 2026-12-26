/**
 * Decides, for the signed-in account, whether the new-features modal is shown, and shows it.
 *
 * The workspace server decides whether: in order, the host waits for the first-run steps before it
 * (use-first-run-ready.ts) and for this window to be the one on screen (one-window.ts), then asks
 * the kernel once (`claim`, ClaimNewFeatures). The kernel answers true to the account's first ask
 * since the announcement set changed and records it as it answers, so no other window, reload,
 * browser or device of the account is told true again. Told true, the host mounts each feature's
 * Source to learn whether it is due and shows the due ones; when none is due, nothing is shown and
 * the set still counts as seen. featuresStep says where it stands, and the notifications question
 * waits for it. Every failure ends with nothing shown and the step clear, said in the console.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Slide, SlideshowExit } from '@/components/slideshow/slide';
import { useFirstRunReady } from '@/components/first-run/use-first-run-ready';
import { useTabIdentity } from '@/hooks/use-tab-identity';
import { featuresStep } from '@/lib/first-run-steps';
import { announceStep, type AnnounceStep, type FeatureDue } from '@/lib/new-features/announce';
import { useOneWindow } from '@/lib/one-window';
import type { TabIdentity } from '@/lib/tab-identity';
import type { FeatureAnnouncement, FeatureContext, FeatureReport } from './feature';
import { NewFeaturesModal } from './NewFeaturesModal';

export interface NewFeaturesHostProps {
  features: readonly FeatureAnnouncement[];
  context: FeatureContext;
  /** The kernel's `show_update` for this window's account; asking records it (ClaimNewFeatures). */
  claim: () => Promise<boolean>;
}

type Reports = ReadonlyMap<string, FeatureReport>;
type Answer = 'unasked' | 'asking' | 'show' | 'done';

const giveWay = (why: string, error?: unknown): void => {
  if (error !== undefined) console.error(`[new-features] ${why}; nothing is announced`, error);
  featuresStep.set('clear');
};

/** Each feature's Source, nested, so every one runs its own hooks; their reports reach `children`. */
function Collect({ features, context, reports, children }: { features: readonly FeatureAnnouncement[]; context: FeatureContext; reports: Reports; children: (reports: Reports) => JSX.Element }): JSX.Element {
  if (features.length === 0) return children(reports);
  const [first, ...rest] = features;
  return (
    <first.Source context={context}>
      {(report: FeatureReport): JSX.Element => (
        <Collect features={rest} context={context} reports={new Map(reports).set(first.id, report)}>{children}</Collect>
      )}
    </first.Source>
  );
}

function Announce({ order, reports }: { order: readonly string[]; reports: Reports }): JSX.Element | null {
  const dues: Map<string, FeatureDue> = new Map([...reports].map(([id, r]: [string, FeatureReport]): [string, FeatureDue] => [id, r.due]));
  const step: AnnounceStep = announceStep(order, dues);
  const [shown, setShown] = useState<readonly string[] | null>(null);
  const [open, setOpen] = useState<boolean>(false);

  useEffect((): void => {
    if (shown !== null) return;
    if (step.show === 'nothing') giveWay('nothing is due');
    if (step.show !== 'slides') return;
    setShown(step.ids);
    setOpen(true);
    featuresStep.set('showing');
  }, [step, shown]);

  if (shown === null) return null;
  const slides: Slide[] = shown.flatMap((id: string): Slide[] => {
    const report: FeatureReport | undefined = reports.get(id);
    return report?.due === 'due' ? [report.slide] : [];
  });
  const close = (_exit: SlideshowExit): void => { setOpen(false); featuresStep.set('clear'); };
  return <NewFeaturesModal open={open} slides={slides} onClose={close} />;
}

export function NewFeaturesHost({ features, context, claim }: NewFeaturesHostProps): JSX.Element | null {
  const ready: boolean = useFirstRunReady();
  const me: TabIdentity | null = useTabIdentity();
  const [answer, setAnswer] = useState<Answer>('unasked');
  const here: boolean = useOneWindow('citadel-new-features', ready && me !== null && answer !== 'done');
  const mounted: MutableRefObject<boolean> = useRef<boolean>(true);
  useEffect((): (() => void) => { mounted.current = true; return (): void => { mounted.current = false; }; }, []);

  useEffect((): void => {
    if (!here || me === null || answer !== 'unasked') return;
    if (me.cid === undefined) { setAnswer('done'); giveWay('this tab has no account to ask for', new Error('no CID')); return; }
    setAnswer('asking');
    // Not cancelled when the window goes to the back: an answer of true is given only once.
    claim().then((show: boolean): void => {
      if (!mounted.current) return;
      setAnswer(show ? 'show' : 'done');
      if (!show) giveWay('this account was shown them before');
    }, (error: unknown): void => {
      if (mounted.current) setAnswer('done');
      giveWay('the workspace server could not say whether anything is new', error);
    });
  }, [here, me, answer, claim]);

  if (answer !== 'show') return null;
  const order: string[] = features.map((f: FeatureAnnouncement): string => f.id);
  return (
    <Collect features={features} context={context} reports={new Map()}>
      {(reports: Reports): JSX.Element => <Announce order={order} reports={reports} />}
    </Collect>
  );
}
