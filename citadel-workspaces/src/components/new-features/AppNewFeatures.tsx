/**
 * The new-features modal as the app runs it: every registered feature, this window's session and
 * the workspace server's answer for its account. Loaded by NewFeaturesInBackground after first paint, so none of it -- the
 * registry, its slides, its pictures -- is on any page's critical path.
 */
import { getCurrentCid } from '@/lib/p2p/current-cid';
import WorkspaceService from '@/lib/workspace-service';
import type { FeatureContext } from './feature';
import { NewFeaturesHost } from './NewFeaturesHost';
import { FEATURE_ANNOUNCEMENTS } from './registry';

const APP_CONTEXT: FeatureContext = { resolveCid: getCurrentCid };
const claim = (): Promise<boolean> => WorkspaceService.claimNewFeatures();

export default function AppNewFeatures(): JSX.Element {
  return <NewFeaturesHost features={FEATURE_ANNOUNCEMENTS} context={APP_CONTEXT} claim={claim} />;
}
