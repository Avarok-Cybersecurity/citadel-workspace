/** A step that did not happen: what, why, and its one way out (lib/recovery-route/surfaces/publishing.ts). */
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery, type Recovery } from '@/lib/recovery-route/recovery';
import type { FailedStep, PublishingStep } from './use-publishing';

const TITLE: { readonly [K in PublishingStep]: string } = {
  read: 'The published page could not be loaded',
  save: 'The draft was not saved',
  publish: 'The page was not published',
  restore: 'The earlier version was not put back',
  'take-down': 'The page was not taken down',
};
const ASK_ABOUT: string = "Could I have the permission to edit or publish this workspace's published page?";

interface PublishingNoticeProps {
  failed: FailedStep;
  focusFields: () => void;
  /** Reads the page again, once the person agrees to lose what they typed. */
  reload: () => Promise<void>;
  dismiss: () => void;
}

function wayOut({ failed, focusFields, reload, dismiss }: PublishingNoticeProps): Recovery {
  switch (failed.failure.way) {
    case 'retry': return recovery('publishing.retry', { retry: failed.again });
    case 'reload': return recovery('publishing.reload', { retry: reload });
    case 'fix': return recovery('publishing.fix', { focus: focusFields });
    case 'permission': return recovery('publishing.permission', { askAbout: ASK_ABOUT });
    case 'known': return recovery('publishing.known', { dismiss });
  }
}

export function PublishingNotice(props: PublishingNoticeProps): JSX.Element {
  return <RecoveryNotice className="text-[13px]" title={TITLE[props.failed.step]} message={props.failed.failure.text} recovery={wayOut(props)} />;
}
