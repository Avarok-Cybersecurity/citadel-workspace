/**
 * A link's card: picture, title, the site's name for itself, and always the link's own domain.
 * In a message it is a link; above the message box (`onRemove`) it is what will be sent, with an x.
 */
import { Globe, X } from 'lucide-react';
import { DocumentLink } from '@/components/shared/DocumentLink';
import type { LinkCardPicture, PlacedCard } from '@/lib/chat/link-card/link-card';

/** Narrower than this, or taller than wide, a picture stands beside the words instead of above them. */
const BANNER_MIN_WIDTH: number = 240;
const isBanner = ({ width, height }: LinkCardPicture): boolean => width >= BANNER_MIN_WIDTH && width >= height * 1.2;

/** Decoration: the title and the domain name the link. Its size is kept before it decodes. */
function Picture({ picture, className }: { picture: LinkCardPicture; className: string }): JSX.Element {
  return <img src={`data:image/jpeg;base64,${picture.jpegBase64}`} alt="" width={picture.width} height={picture.height} className={`object-cover ${className}`} />;
}

function Words({ card, domain, lines }: Pick<PlacedCard, 'card' | 'domain'> & { lines: string }): JSX.Element {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
      <span className="flex min-w-0 items-center gap-[4px] text-xs text-muted-foreground">
        <Globe className="h-[12px] w-[12px] shrink-0" aria-hidden="true" />
        {/* The end of a domain is what says whose it is, so a long one is wrapped and never cut. */}
        <span className="min-w-0 [overflow-wrap:anywhere]" data-testid="link-card-domain">{domain}</span>
      </span>
      {card.title !== null && <span className={`text-sm font-medium text-foreground ${lines}`} data-testid="link-card-title">{card.title}</span>}
      {card.siteName !== null && <span className="truncate text-xs text-muted-foreground" data-testid="link-card-site">{card.siteName}</span>}
    </span>
  );
}

const BOX: string = 'overflow-hidden rounded-md border border-border bg-background text-left text-foreground';

/** Inside a bubble, under its text. */
export function LinkCardInMessage({ card, href, domain }: PlacedCard): JSX.Element {
  const { picture } = card;
  const banner: boolean = picture !== null && isBanner(picture);
  return (
    <div className="mt-[8px] w-[320px] max-w-full" data-testid="link-card">
      <DocumentLink href={href} look="card">
        <span className={`flex ${BOX} ${banner ? 'flex-col' : 'items-start'}`}>
          {picture !== null && <Picture picture={picture} className={banner ? 'h-auto max-h-[200px] w-full' : 'm-[10px] mr-0 h-[64px] w-[64px] shrink-0 rounded'} />}
          <span className="flex min-w-0 flex-1 px-[10px] py-[8px]"><Words card={card} domain={domain} lines="line-clamp-2" /></span>
        </span>
      </DocumentLink>
    </div>
  );
}

/** Above the message box, as it will be sent. */
export function LinkCardToSend({ card, domain, onRemove }: PlacedCard & { onRemove: () => void }): JSX.Element {
  const { picture } = card;
  return (
    <div className={`mb-2 flex max-w-[420px] items-center ${BOX}`} role="group" aria-label={`Preview of ${domain}, sent with your message`} data-testid="link-card-to-send">
      {picture !== null && <span className="relative min-h-[64px] w-[64px] shrink-0 self-stretch"><Picture picture={picture} className="absolute inset-0 h-full w-full" /></span>}
      <span className="flex min-w-0 flex-1 px-[10px] py-[8px]"><Words card={card} domain={domain} lines="line-clamp-1" /></span>
      <button
        type="button" onClick={onRemove} aria-label={`Remove the preview of ${domain}`}
        className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:shadow-[inset_0_0_0_2px_hsl(var(--ring))] focus-visible:outline-none"
      >
        <X className="h-[16px] w-[16px]" aria-hidden="true" />
      </button>
    </div>
  );
}
