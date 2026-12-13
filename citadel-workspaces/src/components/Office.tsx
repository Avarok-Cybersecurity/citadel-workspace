
import { lazy, Suspense, useEffect, useRef, type LazyExoticComponent, type MutableRefObject, type RefObject } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { WorkspaceView } from "./workspace/WorkspaceView";
import { FileManagerContent } from "./file-manager/FileManagerContent";
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { debugLog } from '@/lib/debug-config';
import type { NavigateFunction } from 'react-router';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMotionTier } from '@/hooks/use-motion-tier';
import { usePageEntrance } from '@/hooks/use-page-entrance';
import { APP_STORE_SECTION, FILE_MANAGER_SECTION } from '@/lib/workspace-navigation';

/** The App Store, off the landing page's critical path (check-bundle-budget.mjs). */
const AppStorePage: LazyExoticComponent<() => JSX.Element | null> = lazy(() => import('./citadel-apps/store/AppStorePage'));

export const Office: () => JSX.Element = (): JSX.Element => {
  const location: ReturnType<typeof useLocation> = useLocation();
  const navigate: NavigateFunction = useNavigate();
  const params: URLSearchParams = new URLSearchParams(location.search);
  const nodeId: string | null = params.get("nodeId");
  const section: string | null = params.get("section");
  const { state } = useWorkspace();
  // The node page enters from the side the move went (down from the right, up from the left).
  const page: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  usePageEntrance(page, section === FILE_MANAGER_SECTION || section === APP_STORE_SECTION ? null : nodeId, state.nodes, useMotionTier(), useIsMobile());

  // Track if we've already navigated to prevent loops
  const hasNavigatedToDefault: MutableRefObject<boolean> = useRef(false);

  // Auto-navigate to default node when no nodeId is selected
  // Skip if a section (e.g. "files") is explicitly active
  useEffect(() => {
    if (nodeId || section || hasNavigatedToDefault.current) return;

    // Find the default node from state
    const defaultNode: DomainNode | undefined = Object.values(state.nodes).find(n => n.is_default);
    if (defaultNode) {
      hasNavigatedToDefault.current = true;
      debugLog('Office', `[Office] Navigating to default node: ${defaultNode.name} (${defaultNode.id})`);
      const newParams: URLSearchParams = new URLSearchParams(location.search);
      newParams.set("nodeId", defaultNode.id);
      void navigate(`/workspace?${newParams.toString()}`, { replace: true });
    }
  }, [nodeId, section, state.nodes, location.search, navigate]);

  // Reset the navigation flag when nodeId changes (user manually navigated)
  useEffect(() => {
    if (nodeId) {
      hasNavigatedToDefault.current = false;
    }
  }, [nodeId]);

  // If files section is selected, show file manager
  if (section === FILE_MANAGER_SECTION) {
    return <FileManagerContent />;
  }
  if (section === APP_STORE_SECTION) {
    return <Suspense fallback={null}><AppStorePage /></Suspense>;
  }

  // For all other sections, show the integrated workspace view
  return <div ref={page} className="h-full" data-testid="node-page"><WorkspaceView nodeId={nodeId} /></div>;
};
