/**
 * Whether a string is somewhere the app may be sent: one of app-destinations.json's routes, as an
 * in-app path. The one rule behind a sign-in's return, a secure link's target (target-rules.ts,
 * which the server's kernel secure_links/target.rs agrees with over a shared fixture) and a
 * session's last location. An allowlist: printable ASCII, no backslash, rooted, not
 * protocol-relative, exactly a listed route's segments, at most one non-empty `nodeId`. So a
 * scheme, another origin (`//host`, `/\host`) and the tabs and newlines URL parsers strip never
 * pass. No React and no I/O, so the landing page can carry it.
 */
import DESTINATIONS from '@/app-destinations.json';
import ROUTE_PATHS from '@/app-route-paths.json';

/** `shareable`: a secure link may open it. `any`: every destination. */
export type DestinationScope = 'shareable' | 'any';

/** The longest destination, in bytes (ASCII only, so characters). */
export const MAX_DESTINATION_BYTES: number = DESTINATIONS.maxBytes;

const PRINTABLE_ASCII: RegExp = /^[\x21-\x7e]+$/;
const PARAMETER: RegExp = /^[A-Za-z0-9\-_.%]+$/;

type RouteName = keyof typeof ROUTE_PATHS;
interface Destination { readonly segments: readonly string[]; readonly shareable: boolean }

const LIST: readonly Destination[] = Object.entries(DESTINATIONS.destinations).map(
  ([name, { shareable }]: [string, { shareable: boolean }]): Destination => {
    const path: unknown = ROUTE_PATHS[name as RouteName];
    if (typeof path !== 'string') throw new Error(`app-destinations.json names ${name}, which app-route-paths.json does not`);
    return { segments: path.split('/'), shareable };
  },
);

/** `target` without its query and fragment. */
export function pathOf(target: string): string {
  const end: number = target.search(/[?#]/);
  return end === -1 ? target : target.slice(0, end);
}

function matches(route: readonly string[], path: readonly string[]): boolean {
  if (route.length !== path.length) return false;
  return route.every((part: string, i: number): boolean => {
    const actual: string = path[i];
    if (!part.startsWith(':')) return part === actual;
    return PARAMETER.test(actual) && actual !== '.' && actual !== '..';
  });
}

/** At most one `nodeId`, and a non-empty one: as the server reads the query. */
function nodeIdsAcceptable(target: string): boolean {
  const start: number = target.indexOf('?');
  if (start === -1) return true;
  const query: string = target.slice(start + 1).split('#')[0];
  const ids: string[] = query.split('&').filter((pair: string) => pair.startsWith('nodeId=')).map((pair: string) => pair.slice('nodeId='.length));
  if (ids.length > 1) return false;
  if (ids.length === 0) return true;
  try {
    return decodeURIComponent(ids[0].replace(/\+/g, ' ')) !== '';
  } catch {
    return false;
  }
}

/** Whether `target` is an in-app path to a destination in `scope`. */
export function isDestination(target: string, scope: DestinationScope): boolean {
  if (target.length === 0 || target.length > MAX_DESTINATION_BYTES) return false;
  if (!PRINTABLE_ASCII.test(target) || target.includes('\\')) return false;
  const path: string = pathOf(target);
  if (path.startsWith('//') || !path.startsWith('/')) return false;
  const segments: string[] = path.split('/');
  const listed: boolean = LIST.some((d: Destination) => (scope === 'any' || d.shareable) && matches(d.segments, segments));
  return listed && nodeIdsAcceptable(target);
}
