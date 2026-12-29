/**
 * What a person does to one app tab from the row or the menu: hide it for themselves (said, with
 * Undo, since Delete does it in one key), or remove it for everyone, which asks first: the two are
 * told apart in words wherever they stand.
 */
import { useCallback, useMemo, useState, type MouseEvent } from 'react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from '@/hooks/use-toast';
import type { AppTab } from '@/lib/node-tabs/hidden-tabs';
import type { NodeTabsModel } from './use-node-tabs';
import type { AppTabName } from './use-app-tab-names';

export interface TabActions {
  readonly hide: (tab: AppTab) => void;
  /** Opens the confirmation; the tab is removed only from there. */
  readonly askRemove: (appId: string) => void;
}

export const tabNameOf = (names: ReadonlyMap<string, AppTabName>, appId: string): string => names.get(appId)?.label ?? appId;

export function useTabActions(model: NodeTabsModel, names: ReadonlyMap<string, AppTabName>): { actions: TabActions; confirmation: JSX.Element } {
  const [removing, setRemoving] = useState<string | null>(null);
  const { hide: hideTab, show: showTab, change } = model;
  const hide: (tab: AppTab) => void = useCallback((tab: AppTab): void => {
    hideTab(tab);
    toast({
      title: `${tabNameOf(names, tab.appId)} tab hidden`,
      description: 'Only for you. It is under "⋯" when you want it back.',
      action: { label: 'Undo', onClick: (): void => showTab(tab) },
    });
  }, [hideTab, showTab, names]);
  const actions: TabActions = useMemo((): TabActions => ({ hide, askRemove: setRemoving }), [hide]);
  const name: string = removing === null ? '' : tabNameOf(names, removing);
  const confirmation: JSX.Element = (
    <AlertDialog open={removing !== null} onOpenChange={(open: boolean): void => { if (!open) setRemoving(null); }}>
      <AlertDialogContent className="border-surface bg-card" data-testid="node-tab-remove-confirm">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-foreground">Remove the {name} tab for everyone?</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground/80">
            Everyone in this space loses the tab. The app stays installed, and the tab can be added again.
            To take it out of your own row only, hide it instead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-[44px] border-border bg-transparent text-foreground/80 hover:bg-accent">Keep the tab</AlertDialogCancel>
          <AlertDialogAction
            className="min-h-[44px] bg-destructive hover:bg-destructive/90"
            disabled={model.busy}
            // Stays open until the space has answered: a refused removal is said (use-node-tabs.ts) with the question still up.
            onClick={(event: MouseEvent<HTMLButtonElement>): void => {
              event.preventDefault();
              if (removing !== null) void change({ kind: 'remove', appId: removing }).then((removed: boolean): void => { if (removed) setRemoving(null); });
            }}
          >
            Remove for everyone
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { actions, confirmation };
}
