/**
 * Browse: the categories, "from this workspace" as a filter, and the listings under the store's
 * search (AppsBrowse.tsx). From a space's "+" it lists only what can be a tab there. "Desktop
 * themes" shows the themes in place of the listings (components/desktop/themes).
 */
import type { AppCategory } from 'citadel-workspace-client-ts';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { StoreFilter } from '@/lib/citadel-apps/store/catalogue-view';
import { Switch } from '@/components/ui/switch';
import { AppsBrowse, type TabBrowse } from '../marketplace/AppsBrowse';
import type { MarketplaceData } from '../marketplace/use-marketplace-data';
import { DeskThemesHost } from '@/components/desktop/themes/DeskThemesHost';
import { CategoryChips } from './CategoryChips';

interface BrowseViewProps {
  data: MarketplaceData;
  filter: StoreFilter;
  onFilter: (filter: StoreFilter) => void;
  onOpen: (app: ListedApp) => void;
  tab: TabBrowse | null;
  /** Whether "Desktop themes" is the category shown. */
  themes: boolean;
  onThemes: (themes: boolean) => void;
}

export function BrowseView({ data, filter, onFilter, onOpen, tab, themes, onThemes }: BrowseViewProps): JSX.Element {
  return (
    <div className="flex flex-col gap-[16px]" data-testid="store-browse">
      <CategoryChips
        chosen={themes ? null : filter.category} onChoose={(category: AppCategory | null): void => { onThemes(false); onFilter({ ...filter, category }); }}
        themes={themes} onThemes={onThemes}
      />
      {themes ? <DeskThemesHost /> : (<>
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
      </>)}
    </div>
  );
}
