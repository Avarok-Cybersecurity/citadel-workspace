/** A page that has a control plane, whose answers the test gives at fetch: the page's own I/O seam. */
import { vi } from 'vitest';
import { CONTROL_PLANE_META } from '@/lib/onboarding/control-plane-config';

export const noSuchWorkspace = (): Response => Response.json({ error: 'not-found', detail: 'no such workspace' }, { status: 404 });

/** Returns what was asked, in order. Undone by `vi.unstubAllGlobals()` and `document.head.replaceChildren()`. */
export function onControlPlane(answer: () => Response | Promise<Response>): string[] {
  const asked: string[] = [];
  const meta: HTMLMetaElement = Object.assign(document.createElement('meta'), { name: CONTROL_PLANE_META, content: '/api' });
  document.head.append(meta);
  vi.stubGlobal('fetch', async (url: string): Promise<Response> => { asked.push(url); return answer(); });
  return asked;
}
