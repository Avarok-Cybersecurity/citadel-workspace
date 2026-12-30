/**
 * The store's front page: one Citadel app featured, the apps this workspace uses most, and the
 * categories as a way into Browse. Every word of a listing is a text node.
 */
import type { AppCategory, AppInstall } from 'citadel-workspace-client-ts';
import { Button } from '@/components/ui/button';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import { featuredApp, filterApps } from '@/lib/citadel-apps/store/catalogue-view';
import { AppIconImage } from '../marketplace/AppIconImage';
import { ListingCard } from '../marketplace/ListingCard';
import type { MarketplaceData } from '../marketplace/use-marketplace-data';
import { CategoryChips } from './CategoryChips';

/** How many apps "Popular here" shows before Browse lists the rest. */
const POPULAR: number = 6;

interface FeaturedViewProps {
  data: MarketplaceData;
  onOpen: (app: ListedApp) => void;
  onCategory: (category: AppCategory) => void;
  onBrowse: () => void;
  onThemes: () => void;
}

export function FeaturedView({ data, onOpen, onCategory, onBrowse, onThemes }: FeaturedViewProps): JSX.Element {
  if (data.loading) return <p role="status" className="text-sm text-muted-foreground" data-testid="store-featured-loading">Loading apps…</p>;
  const hero: ListedApp | null = featuredApp(data.apps, data.installs);
  const popular: ListedApp[] = filterApps(data.apps, { query: '', category: null, workspaceOnly: false }, data.installs)
    .filter((a: ListedApp) => a.manifest.id !== hero?.manifest.id).slice(0, POPULAR);
  const installedOf = (id: string): AppInstall | null => data.installs.find((i: AppInstall) => i.app_id === id) ?? null;

  return (
    <div className="flex flex-col gap-[24px]" data-testid="store-featured">
      {hero !== null && (
        <section aria-labelledby="store-hero-name" className="flex flex-col gap-[12px] rounded-xl border border-border bg-card p-[16px] sm:flex-row sm:items-center" data-testid="store-hero" data-app-id={hero.manifest.id}>
          <AppIconImage icon={hero.manifest.icon} size={56} />
          <div className="flex min-w-0 flex-1 flex-col gap-[4px]">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">From Citadel</p>
            <h2 id="store-hero-name" className="break-words text-lg font-semibold text-foreground">{hero.manifest.name}</h2>
            <p className="break-words text-sm text-foreground/80">{hero.manifest.summary}</p>
          </div>
          <Button className="min-h-[44px] self-start sm:self-center" onClick={(): void => onOpen(hero)} data-testid="store-hero-open">See {hero.manifest.name}</Button>
        </section>
      )}
      <section aria-labelledby="store-popular" className="flex flex-col gap-[8px]">
        <div className="flex items-center justify-between gap-[8px]">
          <h2 id="store-popular" className="text-base font-semibold text-foreground">Popular here</h2>
          <Button variant="ghost" className="min-h-[44px]" onClick={onBrowse} data-testid="store-see-all">See all apps</Button>
        </div>
        {popular.length === 0 && hero === null ? (
          <p className="text-sm text-muted-foreground" data-testid="store-featured-empty">No apps are listed yet.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-[8px] lg:grid-cols-2">
            {popular.map((app: ListedApp) => (
              <ListingCard key={`${app.origin}:${app.manifest.id}`} app={app} installed={installedOf(app.manifest.id)} rating={data.ratings.get(app.manifest.id) ?? null} onOpen={onOpen} tab={null} />
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="store-by-category" className="flex flex-col gap-[8px]">
        <h2 id="store-by-category" className="text-base font-semibold text-foreground">By category</h2>
        <CategoryChips chosen={null} onChoose={(c: AppCategory | null): void => { if (c !== null) onCategory(c); }} themes={false} onThemes={onThemes} />
      </section>
    </div>
  );
}
