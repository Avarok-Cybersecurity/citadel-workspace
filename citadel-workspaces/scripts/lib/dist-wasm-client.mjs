/**
 * A bundle a gate is about to serve holds the page's WASM client, or the gate does not start.
 *
 * The page fetches its client from a fixed address (typescript-client/src/wasm-module.ts). A
 * bundle built with an empty public/wasm/ has no such file, and a server with an SPA fallback
 * answers that address with index.html and status 200. The client then fails to compile
 * ("expected magic word 00 61 73 6d, found 3c 21 44 4f"), no agent of either kind ever starts, and
 * every check that needs one fails for a reason that looks like its own subject. validate.yml's
 * ui-browser-gates job served such a bundle for the whole of release #442's CI, and the symptom
 * was read as "the in-page agent does not start on Linux".
 *
 * check-pwa-offline.mjs had this test for itself. It lives here so that every gate that serves
 * dist/ has it: preview-world.mjs asks before it spawns a preview, and
 * check-gates-pin-their-world.mjs fails a gate that serves dist/ by another road without asking.
 */
import { closeSync, existsSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

/** Where the page fetches its client, relative to the served root. */
export const WASM_CLIENT = 'wasm/citadel_internal_service_wasm_client_bg.wasm';

const MAGIC = Buffer.from([0x00, 0x61, 0x73, 0x6d]);
const REMEDY = '  From the repository root: scripts/place-committed-wasm-glue.sh citadel-workspaces/public/wasm\n  Then build again: npm run build';

/** What is wrong with the client under `root`, or undefined when it is a WebAssembly module. */
export function wasmClientProblem(root) {
  const file = join(root, WASM_CLIENT);
  if (!existsSync(file)) {
    return `${root} holds no WASM client (${WASM_CLIENT}): a server would answer that address with index.html, and the page could start no agent.\n${REMEDY}`;
  }
  const head = Buffer.alloc(4);
  const fd = openSync(file, 'r');
  const read = readSync(fd, head, 0, 4, 0);
  closeSync(fd);
  if (read === 4 && head.equals(MAGIC)) return undefined;
  return `${file} is not a WebAssembly module (it begins ${[...head.subarray(0, read)].map((b) => b.toString(16).padStart(2, '0')).join(' ')}, not 00 61 73 6d), so the page could start no agent.\n${REMEDY}`;
}

/** Throws unless `appRoot`/dist can give a page its client. Call it before serving dist/. */
export function assertDistServesItsWasmClient(appRoot) {
  const problem = wasmClientProblem(join(appRoot, 'dist'));
  if (problem !== undefined) throw new Error(problem);
}
