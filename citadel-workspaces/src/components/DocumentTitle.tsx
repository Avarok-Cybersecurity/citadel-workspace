import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { BRAND_NAME } from '@/components/brand/artwork/brand-rules.generated';
import ROUTE_PATHS from '@/app-route-paths.json';
import { LEGAL_DOCUMENT_IDS, LEGAL_SHORT_NAME, legalPath, type LegalDocumentId } from '@/lib/terms/legal-index';

/**
 * Keeps the browser tab title in step with the route.
 *
 * index.html sets one title and nothing ever changed it, so all seven routes
 * rendered as one "— Post-Quantum Secure Collaboration" title. axe
 * cannot report that: a title IS present, and each scan only ever sees one
 * route. What it costs is real — a screen reader announces the same page name
 * wherever you navigate (WCAG 2.4.2), every history entry looks identical, and
 * the installed app's window carries one label for the whole product.
 *
 * One map rather than a hook call in each page: the pages are lazily loaded and
 * a missed one fails silently, leaving the previous route's title in place.
 */
const SUFFIX: typeof BRAND_NAME = BRAND_NAME;

type RouteName = Exclude<keyof typeof ROUTE_PATHS, '$comment'>;

/**
 * A title for every route in app-route-paths.json, by name: a route added there without one fails
 * the type check. A second list of paths here missed /sign-in, /settings and /device-settings,
 * which the sign-in footer links to, and titled them "Page not found".
 */
const TITLES: Readonly<Record<RouteName, string>> = {
  landing: `${BRAND_NAME} · Post-Quantum Secure Collaboration`,
  connect: `Connect · ${SUFFIX}`,
  create: `Create a workspace · ${SUFFIX}`,
  createDone: `Create a workspace · ${SUFFIX}`,
  legal: `Legal · ${SUFFIX}`,
  agent: `Citadel Agent · ${SUFFIX}`,
  signIn: `Sign in · ${SUFFIX}`,
  deviceSettings: `Settings for this device · ${SUFFIX}`,
  deviceSettingsSection: `Settings for this device · ${SUFFIX}`,
  workspace: `Workspace · ${SUFFIX}`,
  messages: `Messages · ${SUFFIX}`,
  directory: `Directory · ${SUFFIX}`,
  settings: `Settings · ${SUFFIX}`,
  settingsSection: `Settings · ${SUFFIX}`,
  group: `Group chat · ${SUFFIX}`,
};

/** A route's pattern, matching it and its subpaths; `/` matches only itself. A `:name` segment is one segment. */
function routePattern(path: string): RegExp {
  if (path === '/') return /^\/$/;
  return new RegExp(`^${path.replace(/:[^/]+/g, '[^/]+')}(\\/|$)`);
}

const ROUTES: ReadonlyArray<readonly [RegExp, string]> = (Object.keys(TITLES) as RouteName[])
  .map((name: RouteName): readonly [string, string] => [ROUTE_PATHS[name], TITLES[name]])
  // The longest path first, so a route's own title wins over its prefix's.
  .sort((a: readonly [string, string], b: readonly [string, string]): number => b[0].length - a[0].length)
  .map(([path, title]: readonly [string, string]): readonly [RegExp, string] => [routePattern(path), title]);

/** First match wins: each legal document by name, then the routes. */
const ROUTE_TITLES: ReadonlyArray<readonly [RegExp, string]> = [
  ...LEGAL_DOCUMENT_IDS.map((id: LegalDocumentId): readonly [RegExp, string] => [new RegExp(`^${legalPath(id)}/?$`), `${LEGAL_SHORT_NAME[id]} · ${SUFFIX}`]),
  ...ROUTES,
];

/** Exported for the test, and so the NotFound copy has one home. */
export function titleForPath(pathname: string): string {
  const match: readonly [RegExp, string] | undefined = ROUTE_TITLES.find(([pattern]) => pattern.test(pathname));
  return match ? match[1] : `Page not found · ${SUFFIX}`;
}

export function DocumentTitle(): null {
  const { pathname } = useLocation();

  useEffect(() => {
    document.title = titleForPath(pathname);
  }, [pathname]);

  return null;
}
