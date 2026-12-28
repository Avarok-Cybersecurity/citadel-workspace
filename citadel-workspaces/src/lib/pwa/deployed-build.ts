/**
 * Which build the site serves now, asked once: `/version.json`, never from a cache. The poll
 * (watch-deployed-version.ts) reads it too; the not-found page asks by itself, at once.
 */
import { debugLog } from '@/lib/debug-config';
import { declaredEntry } from '@/lib/multi-instance/build-identity';
import { TIMEOUT } from '@/lib/timeout-constants';
import { isNewDeploy, readDeployedEntry, VERSION_MANIFEST_PATH } from './deployed-version';

/** The parsed manifest, or null when there is none to read. */
export async function fetchVersionManifest(init: RequestInit): Promise<unknown> {
  const response: Response = await fetch(VERSION_MANIFEST_PATH, { ...init, cache: 'no-store' });
  if (!response.ok) return null;
  return response.json().catch((): null => null);
}

/** `unknown`: the site did not answer in time, or not with a manifest. */
export type DeployedBuild = 'newer' | 'this-one' | 'unknown';

export async function askForTheDeployedBuild(): Promise<DeployedBuild> {
  const running: string | null = declaredEntry();
  if (running === null) return 'unknown';
  try {
    const deployed: string | null = readDeployedEntry(await fetchVersionManifest({ signal: AbortSignal.timeout(TIMEOUT.SERVER_REQUEST_MS) }));
    if (deployed === null) return 'unknown';
    return isNewDeploy(running, deployed, window.location.origin) ? 'newer' : 'this-one';
  } catch (error: unknown) {
    debugLog('PWA', 'The site did not say which build is deployed', error);
    return 'unknown';
  }
}
