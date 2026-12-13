/**
 * The App Store's address: the workspace route with `section=apps`, which replaces the space (and
 * its tab), the conversation on screen and anything the file manager wrote. Pure.
 */
import { APP_STORE_SECTION, enterSection, leaveSection } from '@/lib/workspace-navigation';

export function appStoreHref(search: string): string {
  const params: URLSearchParams = new URLSearchParams(search);
  leaveSection(params);
  params.delete('tab');
  enterSection(params, APP_STORE_SECTION);
  return `/workspace?${params.toString()}`;
}
