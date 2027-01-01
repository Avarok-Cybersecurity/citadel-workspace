/** What an app is told of the page's colours (`AppContext.theme`). Only what the page sets is there. */
const THEME_TOKENS: readonly string[] = ['background', 'foreground', 'primary', 'primary-foreground', 'muted', 'muted-foreground', 'border', 'destructive'];

/** The page's own colours as they are now, each under its token's name, as CSS colours. */
export function theme(): Readonly<Record<string, string>> {
  const style: CSSStyleDeclaration = getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  for (const token of THEME_TOKENS) {
    const value: string = style.getPropertyValue(`--${token}`).trim();
    if (value !== '') out[token] = `hsl(${value})`;
  }
  return out;
}
