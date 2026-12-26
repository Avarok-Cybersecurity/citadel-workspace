/** Notices over a whole page, with the real shell under them: what they must not lie on is drawn too. */
import { useEffect } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { WorkspaceNoticeContext } from '@/components/layout/workspace-notice';
import { KeepPhraseLine } from '@/components/recovery/KeepPhraseNotice';
import { ClaimLaterBanner } from '@/components/ClaimLaterBanner';
import { afterRefusedPlay } from '@/components/call/after-refused-play';
import { CallInProgress, SpacePage } from './scenarios-look.jsx';
import { SPACE_DAY_SCENARIOS } from './scenarios-space-day.jsx';

const NOTHING = () => {};

/** A browser that will not start the call's sound until the page is touched. */
function SoundRefused() {
  useEffect(() => afterRefusedPlay(Object.assign(document.createElement('audio'), { play: () => new Promise(NOTHING) }), new DOMException('', 'NotAllowedError')) ?? undefined, []);
  return <Toaster />;
}

export const PAGE_NOTICE_SCENARIOS = {
  'space-unclaimed': () => <WorkspaceNoticeContext.Provider value={<ClaimLaterBanner visible onClaim={NOTHING} />}>{SPACE_DAY_SCENARIOS['space-day']()}</WorkspaceNoticeContext.Provider>,
  'space-keep-phrase': () => <WorkspaceNoticeContext.Provider value={<KeepPhraseLine onClose={NOTHING} />}>{SPACE_DAY_SCENARIOS['space-day']()}</WorkspaceNoticeContext.Provider>,
  'call-sound-refused': () => <SpacePage><CallInProgress sharing={false}><SoundRefused /></CallInProgress></SpacePage>,
  'call-video-paused': () => <SpacePage><CallInProgress sharing={false} pausedForLink /></SpacePage>,
};
