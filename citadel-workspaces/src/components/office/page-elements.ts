/**
 * The JSX a page may contain: each registered component, and the attributes it may be given.
 *
 * A page is MDX, and MDX is code: `{expression}`, `import`/`export`, `<img onError={…}>`,
 * `<div dangerouslySetInnerHTML={…}>` all ran in every reader's browser, a browser that talks to
 * the local agent. page-sanitize.ts lets through only what is listed here, with literal values,
 * and shows everything else as the text it was written as.
 *
 * Every capitalised entry of the component registry (mdxComponents.tsx) is listed, and nothing
 * else is (a-page-runs-no-author-code.test.ts holds the two together). `del` is the element the
 * strikethrough pre-pass writes (mdx-preprocess.ts).
 *
 * `className` and `style` are never allowed: either can lay a page element over the app's own UI.
 */
export const PAGE_ELEMENT_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  Card: ['title', 'description'],
  Alert: ['title', 'variant'],
  Badge: ['variant'],
  Table: [],
  AppZone: ['app', 'zone', 'height', 'min'],
  del: [],
};

/** Whether `name` is a component a page may use. */
export function isPageElement(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(PAGE_ELEMENT_ATTRIBUTES, name);
}

/** Whether `name` reads as a component reference (MDX looks those up in the registry). */
export function isComponentName(name: string): boolean {
  return /^[A-Z][A-Za-z0-9]*$/.test(name);
}
