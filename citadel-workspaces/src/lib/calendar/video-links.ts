/**
 * The video calls an event points at, found in its location and description: each meeting link
 * named by its service, so the event's popover can offer "Join Zoom" rather than a bare address.
 * Only https links on a known service's own host count: a look-alike host ("zoom.us.example.com")
 * or another scheme is never offered as a join button. Pure: the text is the input.
 */

export interface VideoLink {
  /** The service, as a member knows it: "Zoom", "Google Meet". */
  readonly service: string;
  readonly url: string;
}

interface Service {
  readonly name: string;
  /** Whether `host` is the service's own (itself or a subdomain of it). */
  readonly hosts: readonly string[];
  /** The path a meeting link has there, so a service's home page is not offered as a call. */
  readonly path: RegExp;
}

export const VIDEO_SERVICES: readonly Service[] = [
  { name: 'Zoom', hosts: ['zoom.us', 'zoomgov.com'], path: /^\/(j|my|w|wc)\/./ },
  { name: 'Google Meet', hosts: ['meet.google.com'], path: /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}/i },
  { name: 'Microsoft Teams', hosts: ['teams.microsoft.com', 'teams.live.com'], path: /^\/(l\/meetup-join|meet)\/./ },
  { name: 'Webex', hosts: ['webex.com'], path: /^\/(meet|join|[^/]+\/j\.php)/ },
  { name: 'Jitsi Meet', hosts: ['meet.jit.si'], path: /^\/./ },
  { name: 'Whereby', hosts: ['whereby.com'], path: /^\/./ },
  { name: 'GoTo Meeting', hosts: ['gotomeeting.com', 'meet.goto.com'], path: /^\/(join\/)?./ },
];

const URL_IN_TEXT: RegExp = /https:\/\/[^\s<>"')\]]+/gi;

const onHost = (host: string, own: string): boolean => host === own || host.endsWith(`.${own}`);

/** The service a link is a meeting on, or null when it is not one. */
export function videoServiceOf(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  const host: string = url.hostname.toLowerCase();
  const service: Service | undefined = VIDEO_SERVICES.find((s: Service) => s.hosts.some((h: string) => onHost(host, h)) && s.path.test(url.pathname));
  return service === undefined ? null : service.name;
}

/** Every meeting link in `texts`, in the order met, each once. A trailing full stop or comma is not part of a link. */
export function videoLinksIn(texts: readonly (string | null)[]): VideoLink[] {
  const found: VideoLink[] = [];
  for (const text of texts) {
    if (text === null) continue;
    for (const match of text.matchAll(URL_IN_TEXT)) {
      const url: string = match[0].replace(/[.,;:!?]+$/, '');
      const service: string | null = videoServiceOf(url);
      if (service !== null && !found.some((f: VideoLink) => f.url === url)) found.push({ service, url });
    }
  }
  return found;
}
