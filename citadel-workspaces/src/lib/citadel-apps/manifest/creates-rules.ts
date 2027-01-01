/**
 * `creates`, the products an app creates: `creates_problem`
 * (citadel-workspace-types/src/apps_creates.rs), mirrored rule for rule and held to the shared
 * cases (apps/catalogue/fixtures/manifest-cases.json) like every other manifest field.
 */
import type { AppSurface, FileOpens, ProductCreates } from 'citadel-workspace-client-ts';
import { distinct, plainText } from './manifest-rules-parts';
import { extensionProblem } from './opens-rules';

export const MAX_PRODUCTS: number = 8;
export const MAX_PRODUCT_NAME_CHARS: number = 32;
export const MAX_FILE_NAME_CHARS: number = 64;
/** What no file name holds, on any system a file may be saved to. */
const NOT_IN_A_FILE_NAME: RegExp = /[/\\:*?"<>|]/;

const fileNameOk = (name: string): boolean =>
  plainText(name, MAX_FILE_NAME_CHARS, false) && !NOT_IN_A_FILE_NAME.test(name) && !name.startsWith('.') && !name.endsWith('.');

function productProblem(product: ProductCreates, opens: FileOpens, surfaces: readonly AppSurface[]): string | null {
  const { name } = product;
  if (!plainText(name, MAX_PRODUCT_NAME_CHARS, false)) return `a product's name is not 1 to ${MAX_PRODUCT_NAME_CHARS} characters of plain text`;
  const extension: string | null = extensionProblem(product.extension);
  if (extension !== null) return `"${name}": ${extension}`;
  if (!fileNameOk(product.file_name)) return `"${name}": its file name is not one`;
  if (!opens.extensions.includes(product.extension)) return `"${name}": the app does not open what it creates`;
  if (!surfaces.includes(product.surface)) return `"${name}": its surface is not one the app paints, so nothing would show it`;
  if (product.widget === true && product.surface !== 'desktop_window') return `"${name}": it stands on a desktop as a card, so a desktop's window has to show it`;
  return null;
}

export function createsProblem(creates: readonly ProductCreates[], opens: FileOpens | undefined, surfaces: readonly AppSurface[]): string | null {
  const count: number = creates.length;
  if (count === 0 || count > MAX_PRODUCTS) return `${count} products, not 1 to ${MAX_PRODUCTS}`;
  if (opens === undefined) return 'the app opens no files, so not what it creates';
  for (const product of creates) {
    const why: string | null = productProblem(product, opens, surfaces);
    if (why !== null) return why;
  }
  return distinct(creates.map((p: ProductCreates): string => p.name)) ? null : 'two products have the same name';
}
