/**
 * Your own role and what it lets you do, in the workspace and in each space: the lower half of
 * Settings, Profile. Read-only; the workspace's administrators change roles in Members and roles.
 */

import { Trace } from '@/components/loading/Trace';
import { useState, useEffect, useMemo } from 'react';
import { CheckCircle2, XCircle, Building2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/contexts/PermissionsContext';
import { runAsyncSetup } from '@/lib/utils/async-utils';
import { permissionSections, type PermissionSection } from './permission-sections';
import { RoleBadge, GroupedPermissionTable } from './PermissionWidgets';
import { ParentNodePermissionSection } from './PermissionNodeSections';
import { pluralLevelLabel } from '@/components/layout/sidebar/FocusedTree/level-labels';

/**
 * Main PermissionsSettingsTab component
 */
export function PermissionsSettingsTab(): JSX.Element {
  const { state } = useWorkspace();
  const {
    loading,
    error,
    refreshPermissions,
    fetchPermissionsForDomain,
  } = usePermissions();
  const [isRefreshing, setIsRefreshing] = useState(false);

  const workspaceId: string | undefined = state.workspace?.id;
  const workspaceName: string = state.workspace?.name || 'Workspace';

  // Fetch workspace permissions on mount
  useEffect(() => {
    if (workspaceId) {
      runAsyncSetup(async () => {
        await fetchPermissionsForDomain(workspaceId);
      });
    }
  }, [workspaceId, fetchPermissionsForDomain]);

  const nodesWithChildren: PermissionSection[] = useMemo((): PermissionSection[] => permissionSections(Object.values(state.nodes)), [state.nodes]);

  const handleRefresh = async (): Promise<void> => {
    setIsRefreshing(true);
    await refreshPermissions();
    setIsRefreshing(false);
  };

  if (!workspaceId) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
        <Building2 className="h-12 w-12 mb-4 opacity-50" />
        {state.loading.workspace ? <p role="status">Loading your permissions…</p> : <>
          <p>No workspace loaded</p>
          <p className="text-sm text-muted-foreground mt-1">Join a workspace to see your permissions.</p>
        </>}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-12">
        <XCircle className="h-12 w-12 text-destructive mb-4" />
        <p className="text-destructive-emphasis">Failed to load permissions</p>
        <p className="text-sm text-muted-foreground mt-1">{error}</p>
        <Button variant="outline" size="sm" onClick={handleRefresh} className="mt-4">
          <RefreshCw className="h-4 w-4 mr-2" />
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-[18px] space-y-4 border-t border-border pt-[18px]" data-testid="your-permissions">
      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold text-foreground">Your role and permissions</h2>
          <p className="mt-[2px] text-[13px] text-muted-foreground">What you can do in the workspace and in each space.</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleRefresh}
          disabled={isRefreshing || loading}
          className="min-h-[36px] shrink-0 border-border text-foreground hover:bg-accent max-md:min-h-[44px]"
        >
          {isRefreshing || loading ? (
            <Trace className="h-4 w-4" label={null} />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          <span className="ml-2">Refresh</span>
        </Button>
      </div>

      {/* Nested Permission Tree */}
      <Accordion type="multiple" defaultValue={[`workspace-${workspaceId}`]} className="w-full">
        <AccordionItem value={`workspace-${workspaceId}`} className="border-border">
          <AccordionTrigger className="text-foreground hover:text-foreground hover:no-underline">
            <div className="flex items-center gap-3">
              <Building2 className="h-5 w-5 text-primary-accent" />
              <span className="font-medium">{workspaceName}</span>
              <RoleBadge />
              {loading && <Trace className="h-4 w-4 text-muted-foreground" label="Loading permissions" />}
            </div>
          </AccordionTrigger>
          <AccordionContent>
            <div className="pl-2 space-y-4">
              <div className="mb-4">
                <GroupedPermissionTable domainId={workspaceId} />
              </div>

              {nodesWithChildren.length > 0 && (
                <div>
                  <h4 className="text-sm font-medium text-muted-foreground mb-2">{pluralLevelLabel(nodesWithChildren.map((n: PermissionSection) => n.entityType))}</h4>
                  <Accordion type="multiple" className="w-full">
                    {nodesWithChildren.map((node) => (
                      <ParentNodePermissionSection
                        key={node.id}
                        nodeId={node.id}
                        nodeName={node.name}
                        entityType={node.entityType}
                        children={node.children}
                      />
                    ))}
                  </Accordion>
                </div>
              )}

              {nodesWithChildren.length === 0 && (
                <p className="text-sm text-muted-foreground italic pl-2" data-testid="permissions-spaces-empty">
                  {state.loading.nodes ? 'Loading spaces…' : state.nodesUnavailable ? 'The spaces did not load. Reload the page to try again.' : 'No spaces in this workspace yet'}
                </p>
              )}
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>

      {/* Legend */}
      <div className="border-t border-border pt-4">
        <p className="text-xs text-muted-foreground mb-2">Legend</p>
        <div className="flex flex-wrap gap-4 text-xs">
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-success-emphasis" />
            <span className="text-muted-foreground">Allowed</span>
          </div>
          <div className="flex items-center gap-1.5">
            <XCircle className="h-3.5 w-3.5 text-destructive" />
            <span className="text-muted-foreground">Denied</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5 text-primary-accent" />
            <span className="text-muted-foreground">Workspace</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default PermissionsSettingsTab;
