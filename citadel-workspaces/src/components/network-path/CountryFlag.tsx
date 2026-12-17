/**
 * A relay's flag, from the country its operator declared: named by `aria-label` and by `title` (a
 * platform without flag glyphs, such as Windows, draws the two letters instead), and nothing at all
 * for a relay that declared none (Cloudflare's anycast relay among them).
 */
import { countryFlag, countryName } from '@/lib/country/country-flag';

export function CountryFlag({ code }: { code: string | null }): JSX.Element | null {
  const flag: string | null = countryFlag(code);
  const name: string | null = countryName(code);
  if (flag === null || name === null) return null;
  return <span role="img" aria-label={name} title={name} data-testid="np-country-flag" className="shrink-0 leading-none">{flag}</span>;
}
