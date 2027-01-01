/**
 * What the desktop hands its bar besides the desktop itself: the screen it can fill, who may see
 * it, what its ground can do just now, how it can look, and the way to an app's page.
 */
import type { PaneFullscreen } from '@/hooks/use-pane-fullscreen';
import type { GroundDo, MenuRow } from '@/lib/desktop/desk-actions';
import type { Sharing } from '../../../ground-model';

/** What a desktop's ground can do, and the one way to do it. */
export interface GroundHand { readonly rows: readonly MenuRow<GroundDo>[]; readonly run: (what: GroundDo) => void }
export interface BarShell {
  /** null where the desktop is drawn in a page that cannot give it the screen. */
  readonly screen: PaneFullscreen | null;
  /** null for a private desktop, which nobody else can be let see. */
  readonly sharing: Sharing | null;
  /** The current desktop's ground as it is now: read when a menu opens, never kept. */
  readonly ground: () => GroundHand | null;
  readonly looks: readonly { readonly id: string; readonly name: string }[];
  readonly look: string;
  readonly onLook: (id: string) => void;
  readonly onAppPage: (appId: string) => void;
}
