/**
 * A feature the new-features modal can announce: a component that finds out whether it is due for
 * this account and, if so, draws its slide -- live, so a slide's settings row shows what it
 * changed. Composed, not inherited: NewFeaturesHost nests each unshown feature's Source and reads
 * their reports (lib/new-features/announce.ts decides what is shown) once the workspace server says
 * the account is still to be shown the current set.
 */
import type { ComponentType } from 'react';
import type { Slide } from '@/components/slideshow/slide';
import type { FeatureDue } from '@/lib/new-features/announce';

/** What a feature may need from the page it is announced on. */
export interface FeatureContext {
  /** The session this window acts as (lib/p2p/current-cid.ts in the app). */
  readonly resolveCid: () => Promise<bigint | null>;
}

/** Its slide is there whenever it is due. */
export type FeatureReport =
  | { readonly due: Exclude<FeatureDue, 'due'> }
  | { readonly due: 'due'; readonly slide: Slide };

export interface FeatureSourceProps {
  context: FeatureContext;
  children: (report: FeatureReport) => JSX.Element;
}

export interface FeatureAnnouncement {
  /** Never reuse one. */
  readonly id: string;
  /**
   * The announcement set's version it first shipped in: citadel-workspace-types' NEW_FEATURES_VERSION,
   * which the workspace server shows each account once per (registry.ts's test holds them together).
   */
  readonly introducedIn: number;
  readonly Source: ComponentType<FeatureSourceProps>;
}
