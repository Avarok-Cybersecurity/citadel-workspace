/**
 * Cloudflare Turnstile as `window.turnstile`, for the harness: the harness may not fetch or solve
 * a real challenge, so this draws a box the size of the real widget (normal size: a 300x65 iframe,
 * which does not shrink) in the theme it was asked for and, for Cloudflare's always-pass TEST site
 * key, issues a dummy token.
 */
import { ADMISSION_PATH } from '@/lib/admission/discovery';
import { CONTROL_PLANE_META } from '@/lib/onboarding/control-plane-config';
import type { TurnstileApi, TurnstileRenderOptions } from '@/lib/onboarding/turnstile';

export const ALWAYS_PASS: string = '1x00000000000000000000AA';

export function installHarnessTurnstile(): void {
  const api: TurnstileApi = {
    render(container: HTMLElement, options: TurnstileRenderOptions): string {
      const box: HTMLDivElement = document.createElement('div');
      // Cloudflare's two themes, roughly: what matters here is size, and which theme was asked for.
      const colours: string = options.theme === 'light' ? 'background:#fafafa;color:#232323' : 'background:#232323;color:#fafafa';
      box.style.cssText = `width:300px;min-width:300px;flex-shrink:0;height:65px;box-sizing:border-box;border:1px solid #797979;border-radius:4px;display:flex;align-items:center;padding:0 16px;font:14px system-ui;${colours}`;
      box.dataset.theme = options.theme;
      box.textContent = 'Success!';
      container.appendChild(box);
      if (options.sitekey === ALWAYS_PASS) setTimeout((): void => options.callback('XXXX.DUMMY.TOKEN.XXXX'), 0);
      return 'harness-widget';
    },
    reset(): void {},
    remove(): void {},
  };
  window.turnstile = api;
}

/**
 * The page as the hosted deployment serves it to a workspace that asks for the check: its control
 * plane meta filled with "/api", and `/api/admission/<slug>` answering required, with the TEST key.
 */
export function answerAdmissionDiscovery(slug: string): void {
  const meta: HTMLMetaElement = document.createElement('meta');
  meta.name = CONTROL_PLANE_META;
  meta.content = '/api';
  document.head.appendChild(meta);
  const real: typeof window.fetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    String(input) === `/api${ADMISSION_PATH}/${slug}`
      ? Promise.resolve(new Response(JSON.stringify({ turnstile: { required: true, siteKey: ALWAYS_PASS } }), { headers: { 'content-type': 'application/json' } }))
      : real(input, init);
}
