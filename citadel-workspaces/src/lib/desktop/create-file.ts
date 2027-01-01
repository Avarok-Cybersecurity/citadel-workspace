/**
 * What "Create File" lists on a desktop: every product (`creates` in a signed manifest) of the
 * installed apps the person may use in this space, that a window can show. Apps come in name
 * order, each one's products in the order it declares them. Pure: the installs, their listings
 * and who is asking are handed in.
 */
import type { AppIcon, AppInstall, AppSurface, ProductCreates } from 'citadel-workspace-client-ts';
import { covers } from '@/lib/citadel-apps/install-covers';
import { extensionOf } from '@/lib/citadel-apps/openers/file-extension';
import type { InstalledApp } from '@/lib/citadel-apps/openers/installed-openers';
import { surfacesOf } from '@/lib/citadel-apps/runtime/placement';
import { surfacesOn } from '@/lib/citadel-apps/surfaces';
import type { SurfaceChoices } from '@/lib/workspace-service/apps-surface-operations';

export interface CreatableFile {
  readonly appId: string;
  readonly appName: string;
  readonly icon: AppIcon;
  /** What the list calls it. */
  readonly name: string;
  /** The name a new one is suggested, extension included. */
  readonly fileName: string;
  /** Which of the app's surfaces shows it. */
  readonly surface: AppSurface;
  /** Whether one can stand on a desktop as a card, in place of its icon. */
  readonly widget: boolean;
}

/** Who is asking, and where. */
export interface DesktopReach {
  readonly me: string;
  readonly nodeId: string;
  /** The space's ancestors, nearest first. */
  readonly ancestors: readonly string[];
  /** The installs this person turned off for themselves. */
  readonly disabledForMe: ReadonlySet<string>;
  /** The surfaces installers turned off some of, per install. */
  readonly chosen: SurfaceChoices;
}

const usable = (install: AppInstall, r: DesktopReach): boolean =>
  install.state === 'Active' && !r.disabledForMe.has(install.id) && covers(install.scope, r.me, r.nodeId, r.ancestors);

export function creatableFiles(installed: readonly InstalledApp[], reach: DesktopReach): CreatableFile[] {
  const listed: Set<string> = new Set();
  return installed
    .filter(({ install }: InstalledApp): boolean => usable(install, reach))
    .sort((a: InstalledApp, b: InstalledApp): number => a.app.manifest.name.localeCompare(b.app.manifest.name))
    .flatMap(({ install, app: { manifest } }: InstalledApp): CreatableFile[] => {
      const on: readonly AppSurface[] = surfacesOn(manifest.surfaces, reach.chosen.get(install.id) ?? null).filter((s: AppSurface): boolean => surfacesOf('window').includes(s));
      return (manifest.creates ?? []).flatMap((p: ProductCreates): CreatableFile[] => {
        // An app installed twice here lists a product once.
        const key: string = `${manifest.id}/${p.name}`;
        if (!on.includes(p.surface) || listed.has(key)) return [];
        listed.add(key);
        return [{ appId: manifest.id, appName: manifest.name, icon: manifest.icon, name: p.name, fileName: `${p.file_name}.${p.extension}`, surface: p.surface, widget: p.widget === true }];
      });
    });
}

const isOne = (name: string) => (f: CreatableFile): boolean => extensionOf(f.fileName) === extensionOf(name);

/** The app that makes files like the one called `name`: what opens it here while the person has chosen no other. */
export const makerOf = (name: string, creatable: readonly CreatableFile[]): string | null => creatable.find(isOne(name))?.appId ?? null;
/** The app that shows the file called `name` as a card: one whose product, of that extension, can be one. */
export const widgetAppFor = (name: string, creatable: readonly CreatableFile[]): string | null => makerOf(name, creatable.filter((f: CreatableFile): boolean => f.widget));
