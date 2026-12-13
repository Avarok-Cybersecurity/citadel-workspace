/**
 * Browse: the categories, "from this workspace" as a filter, and the listings under the store's
 * search (AppsBrowse.tsx). From a space's "+" it lists only what can be a tab there.
 */
import type { AppCategory } from 'citadel-workspace-client-ts';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { StoreFilter } from '@/lib/citadel-apps/store/catalogue-view';
import { Switch } from '@/components/ui/switch';
import { AppsBrowse, type TabBrowse } from '../marketplace/AppsBrowse';
import type { MarketplaceData } from '../marketplace/use-marketplace-data';
import { CategoryChips } from './CategoryChips';

interface BrowseViewProps {
  data: MarketplaceData;
  filter: StoreFilter;
  onFilter: (filter: StoreFilter) => void;
  onOpen: (app: ListedApp) => void;
  tab: TabBrowse | null;
}

export function BrowseView({ data, filter, onFilter, onOpen, tab }: BrowseViewProps): JSX.Element {
  return (
    <div className="flex flex-col gap-[16px]" data-testid="store-browse">
      <CategoryChips chosen={filter.category} onChoose={(category: AppCategory | null): void => onFilter({ ...filter, category })} />
      <div className="flex min-h-[44px] items-center gap-[12px] self-start text-sm text-foreground">
        <Switch
          id="store-from-workspace"
          checked={filter.workspaceOnly}
          onCheckedChange={(workspaceOnly: boolean): void => onFilter({ ...filter, workspaceOnly })}
          data-testid="store-from-workspace"
        />
        <label htmlFor="store-from-workspace">Only apps from this workspace</label>
      </div>
      <AppsBrowse data={data} filter={filter} onOpen={onOpen} tab={tab} />
    </div>
  );
}
