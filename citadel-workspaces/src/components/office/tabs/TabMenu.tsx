/**
 * The tab menu ("⋯"): hide the open app tab for yourself, show one you hid, and, for who may
 * change the space, reorder the open app tab or remove it for everyone (which asks first), make
 * this page follow the workspace's default tabs again, or make this page's tabs the default for
 * every page. A button with a menu, not a drag or a hover affordance, so it works the same by
 * touch, keyboard and pointer; it is drawn only when it has a row, and offers only what this
 * person may do.
 */
import { ArrowLeft, ArrowRight, Eye, EyeOff, LayoutGrid, MoreHorizontal, Trash2, Undo2, X, type LucideIcon } from 'lucide-react';
import type { MoreAction } from '../OfficeMoreMenu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { appIdsOf, type NodeTab } from '@/lib/node-tabs/tab-list';
import type { AppTab } from '@/lib/node-tabs/hidden-tabs';
import type { NodeTabsModel, TabChange } from './use-node-tabs';
import type { AppTabName } from './use-app-tab-names';
import { tabNameOf, type TabActions } from './use-tab-actions';

interface TabMenuProps {
  model: NodeTabsModel;
  names: ReadonlyMap<string, AppTabName>;
  actions: TabActions;
}

interface MenuItem {
  key: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  disabled: boolean;
  /** Why it is disabled, for a menu whose rows say so; absent where it is not. */
  why?: string;
}

/** What this person may do from the menu with `model` as it stands; empty means no menu. */
export function tabMenuItems(model: NodeTabsModel, names: ReadonlyMap<string, AppTabName>, actions: TabActions): MenuItem[][] {
  // A refused or failed change is toasted by `change` itself (use-node-tabs.ts).
  const changes = (change: TabChange): (() => void) => (): void => { void model.change(change); };
  const open: NodeTab | undefined = model.tabs.find((tab: NodeTab): boolean => tab.key === model.active);
  const appIds: string[] = appIdsOf(model.list);
  const groups: MenuItem[][] = [];
  if (open?.kind === 'app') {
    const at: number = appIds.indexOf(open.appId);
    const name: string = tabNameOf(names, open.appId);
    const own: MenuItem[] = [{ key: 'hide', label: `Hide the ${name} tab for me`, icon: EyeOff, run: (): void => actions.hide(open), disabled: false }];
    if (model.canConfigure) {
      own.push(
        { key: 'left', label: `Move ${name} left`, icon: ArrowLeft, run: changes({ kind: 'left', appId: open.appId }), disabled: at <= 0, why: `${name} is the first app tab. Page and Chat stay before it.` },
        { key: 'right', label: `Move ${name} right`, icon: ArrowRight, run: changes({ kind: 'right', appId: open.appId }), disabled: at >= appIds.length - 1, why: `${name} is already the last tab.` },
        { key: 'remove', label: `Remove the ${name} tab for everyone`, icon: Trash2, run: (): void => actions.askRemove(open.appId), disabled: false },
      );
    }
    groups.push(own);
  }
  // The Desktop tab is this person's own: closing it is theirs to do, and the only way on a phone, where the row draws no "×".
  if (open?.kind === 'desktop') groups.push([{ key: 'close-desktop', label: 'Close the Desktop tab', icon: X, run: model.desktop.close, disabled: false }]);
  if (model.hidden.length > 0) {
    groups.push(model.hidden.map((tab: AppTab): MenuItem => (
      { key: `show:${tab.appId}`, label: `Show the ${tabNameOf(names, tab.appId)} tab`, icon: Eye, run: (): void => model.show(tab), disabled: false }
    )));
  }
  const page: MenuItem[] = [];
  if (model.canConfigure && model.list.source === 'node' && !model.list.workspaceHasNoDefault) {
    page.push({ key: 'follow', label: 'Use the workspace’s default tabs here', icon: Undo2, run: changes({ kind: 'follow-default' }), disabled: false });
  }
  if (model.canSetDefault && model.list.refused === null) {
    page.push({ key: 'everywhere', label: 'Use these tabs on every page', icon: LayoutGrid, run: changes({ kind: 'use-everywhere' }), disabled: false });
  }
  if (page.length > 0) groups.push(page);
  return groups;
}

/** The same rows for the space bar's "⋯", where the tab row stands under one (OfficeMoreMenu). */
export function tabMoreActions(model: NodeTabsModel, names: ReadonlyMap<string, AppTabName>, actions: TabActions): MoreAction[][] {
  return tabMenuItems(model, names, actions).map((group: MenuItem[]): MoreAction[] => group.map((item: MenuItem): MoreAction => ({
    key: `tab-${item.key}`, label: item.label, icon: item.icon, address: { 'data-testid': `node-tab-menu-${item.key}` },
    run: item.run,
    ...(model.busy ? { blocked: 'Saving the last change…' } : item.disabled ? { blocked: item.why ?? 'Not available here.' } : {}),
  })));
}

export function TabMenu({ model, names, actions }: TabMenuProps): JSX.Element | null {
  const groups: MenuItem[][] = tabMenuItems(model, names, actions);
  if (groups.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Tab options"
          title="Tab options"
          disabled={model.busy}
          data-testid="node-tab-menu"
          className="flex h-[44px] w-[44px] flex-shrink-0 items-center justify-center self-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <MoreHorizontal aria-hidden className="h-[18px] w-[18px]" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[240px]">
        {groups.map((group: MenuItem[], index: number): JSX.Element => (
          <div key={group[0].key} role="none">
            {index > 0 && <DropdownMenuSeparator />}
            {group.map((item: MenuItem): JSX.Element => (
              <DropdownMenuItem
                key={item.key}
                disabled={item.disabled}
                className="min-h-[44px]"
                data-testid={`node-tab-menu-${item.key}`}
                onSelect={item.run}
              >
                {item.label}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
