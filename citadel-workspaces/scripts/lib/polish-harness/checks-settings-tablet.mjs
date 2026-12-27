import { SETTINGS_CHECKS } from './checks-settings.mjs';

/**
 * At 768px a section has the least room it ever gets: 272px, beside the sidebar and the list. General's "Remove
 * workspace terms" ran 24px past it and the section scrolled sideways, while 1280 and 390 both fitted.
 */
async function everySectionFitsATablet({ page, url, viewport }) {
  if (viewport.width < 768) return;
  const tablet = { width: 768, height: 1024 };
  await page.setViewportSize(tablet);
  await SETTINGS_CHECKS.everySectionFitsItsPage({ page, url, viewport: tablet });
}
everySectionFitsATablet.colourBlind = true;

export const SETTINGS_TABLET_CHECKS = { everySectionFitsATablet };
