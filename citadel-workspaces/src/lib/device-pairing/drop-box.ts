/**
 * This site's pairing drop box (deploy/tenant-worker/control/pairing-routes.mjs), as the
 * pairing flows see it. Each slot of a pairing is written once and read once:
 *
 *   PUT  /pair/v1/<digest_hex>/<slot>  201 stored; 409 already written; 413 too large; 429 busy
 *   GET  /pair/v1/<digest_hex>/<slot>  200 the body, now deleted; 404 nothing waiting
 *
 * A GET that finds nothing is not a failure (the other device has not written yet), so `take`
 * answers null for it. Every other refusal is a DropBoxRefusal naming what happened.
 *
 * A site without a drop box answers the same addresses with its own page, 200 and all, so only
 * JSON is read as the drop box's refusal and only bytes as a blob; anything else is `no-drop-box`.
 */
/** `done`: a handover's last word, the new primary's proof for the old one. */
export type PairingSlot = 'offer' | 'hello' | 'grant' | 'done';

export interface DropBox {
  put: (digestHex: string, slot: PairingSlot, body: Uint8Array) => Promise<void>;
  /** The slot's body, deleted as it is read; null when nothing is waiting there. */
  take: (digestHex: string, slot: PairingSlot) => Promise<Uint8Array | null>;
}

export type DropBoxProblem = 'already-written' | 'too-large' | 'busy' | 'refused' | 'unreachable' | 'no-drop-box';

export class DropBoxRefusal extends Error {
  readonly problem: DropBoxProblem;
  /** For `busy`: how long the drop box asked us to wait, in seconds. */
  readonly retryAfterS: number | null;
  constructor(problem: DropBoxProblem, detail: string, retryAfterS: number | null) {
    super(detail);
    this.name = 'DropBoxRefusal';
    this.problem = problem;
    this.retryAfterS = retryAfterS;
  }
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

const JSON_TYPE: string = 'application/json';
const BLOB_TYPE: string = 'application/octet-stream';
const isType = (response: Response, type: string): boolean => (response.headers.get('content-type') ?? '').toLowerCase().startsWith(type);

/** The drop box's own answer, or what else answered in its place. */
function fromDropBox(response: Response, success: boolean): Response {
  if (response.status >= 500) throw new DropBoxRefusal('unreachable', `the site answered ${response.status}`, null);
  if (!success && (response.ok || !isType(response, JSON_TYPE))) throw new DropBoxRefusal('no-drop-box', `this site answered ${response.status} with no drop box`, null);
  return response;
}

function problemOf(status: number): DropBoxProblem {
  if (status === 409) return 'already-written';
  if (status === 413) return 'too-large';
  if (status === 429) return 'busy';
  return 'refused';
}

async function refusalOf(response: Response): Promise<DropBoxRefusal> {
  const retry: number = Number(response.headers.get('retry-after'));
  let detail: string = `the drop box answered ${response.status}`;
  try {
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null && typeof (body as { detail?: unknown }).detail === 'string') detail = (body as { detail: string }).detail;
  } catch { /* a body that is not JSON: the status says it */ }
  return new DropBoxRefusal(problemOf(response.status), detail, Number.isFinite(retry) && retry > 0 ? retry : null);
}

async function reach(fetchFn: Fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchFn(url, { ...init, cache: 'no-store', credentials: 'omit' });
  } catch (error) {
    throw new DropBoxRefusal('unreachable', error instanceof Error ? error.message : String(error), null);
  }
}

/** The drop box at `origin` (the site the page is served from), over `fetchFn`. */
export function httpDropBox(origin: string, fetchFn: Fetch): DropBox {
  const url = (digestHex: string, slot: PairingSlot): string => `${origin}/pair/v1/${digestHex}/${slot}`;
  return {
    put: async (digestHex: string, slot: PairingSlot, body: Uint8Array): Promise<void> => {
      const response: Response = await reach(fetchFn, url(digestHex, slot), {
        method: 'PUT', headers: { 'content-type': BLOB_TYPE }, body: new Uint8Array(body),
      });
      fromDropBox(response, response.status === 201);
      if (response.status !== 201) throw await refusalOf(response);
    },
    take: async (digestHex: string, slot: PairingSlot): Promise<Uint8Array | null> => {
      const response: Response = await reach(fetchFn, url(digestHex, slot), { method: 'GET' });
      fromDropBox(response, response.status === 200 && isType(response, BLOB_TYPE));
      if (response.status === 404) return null;
      if (response.status !== 200) throw await refusalOf(response);
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}
