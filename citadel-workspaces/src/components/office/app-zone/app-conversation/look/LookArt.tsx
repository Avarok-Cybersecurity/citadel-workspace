/**
 * The page's own drawings for the "landscape" skin: icons, the marks beside a provider's name, a
 * bot's picture with its fixed mark, and the landscape. Nothing here comes from an app or from
 * outside: an app chooses an icon by name and a bot by its key.
 */
import { memo, useId, type NamedExoticComponent, type ReactNode } from 'react';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationBot } from '@/lib/citadel-apps/sdk/generated/ConversationBot';
import type { ConversationIcon } from '@/lib/citadel-apps/sdk/generated/ConversationIcon';
import { botFace, claimShape, type BotFace, type ClaimShape } from './bot-face';
import { LANDSCAPE_BOX, landscapePaths } from './landscape';

export type LookIconName = ConversationIcon | 'send' | 'copy' | 'check' | 'off' | 'warn' | 'window' | 'bot' | 'plus';

const ICONS: Readonly<Record<LookIconName, ReactNode>> = {
  tiles: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.8" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8" /></>,
  notes: <><rect x="4" y="4" width="16" height="6" rx="1.5" /><rect x="4" y="14" width="16" height="6" rx="1.5" /><path d="M7 7h6M7 17h9" /></>,
  tree: <><circle cx="12" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="19" r="2" /><path d="M12 7v5M12 12l-6 5M12 12l6 5" /></>,
  bell: <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" />,
  machine: <><rect x="4" y="5" width="16" height="11" rx="2" /><path d="M9 20h6M12 16v4" /></>,
  setup: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 10l3 2.5L7 15M12.5 15H17" /></>,
  send: <path d="M5 12h13M13 6l6 6-6 6" />,
  copy: <><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M5 15V6a1 1 0 0 1 1-1h9" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  off: <path d="M4 4l16 16M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 3-2M19 13a10 10 0 0 0-5.5-2.8M12 20h.01" />,
  warn: <path d="M12 4l9 16H3zM12 10v4M12 17h.01" />,
  window: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18" /></>,
  bot: <><rect x="5" y="8" width="14" height="10" rx="3" /><path d="M12 8V4.5M9.5 13h.01M14.5 13h.01" /><circle cx="12" cy="3.6" r="1" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
};

export function LookIcon({ name }: { name: LookIconName }): JSX.Element {
  return <svg className="al-ico" viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>;
}

const SHAPES: Readonly<Record<ClaimShape | 'none', ReactNode>> = {
  diamond: <path d="M9 2l7 7-7 7-7-7z" />,
  ring: <><circle cx="9" cy="9" r="6.5" /><circle className="f" cx="9" cy="9" r="2" /></>,
  triangle: <path d="M9 2.5l7 12.5H2z" />,
  square: <><rect x="3" y="3" width="12" height="12" rx="2" /><path d="M3 9h12" /></>,
  none: <circle cx="9" cy="9" r="6.5" />,
};

/** What a bot's own client states. `first` adds "says it is": nothing here is proven. */
export function LookClaim({ bot, first = false }: { bot: ConversationBot; first?: boolean }): JSX.Element {
  if (bot.claim === null) {
    return <span className="al-claim al-none" data-testid="app-look-claim"><svg viewBox="0 0 18 18" aria-hidden="true">{SHAPES.none}</svg>Provider and model not stated</span>;
  }
  const provider: string = visibleLine(bot.claim.provider);
  return (
    <span className="al-claim" data-testid="app-look-claim">
      <svg viewBox="0 0 18 18" aria-hidden="true">{SHAPES[claimShape(provider)]}</svg>
      <span><bdi>{provider}</bdi> · <bdi>{visibleLine(bot.claim.model)}</bdi></span>
      {first && <i>says it is</i>}
    </span>
  );
}

const EYES: Readonly<Record<BotFace['eyes'], ReactNode>> = {
  round: <><circle cx="38" cy="54" r="6" /><circle cx="62" cy="54" r="6" /></>,
  bars: <><rect x="30" y="50" width="15" height="7" rx="3.5" /><rect x="55" y="50" width="15" height="7" rx="3.5" /></>,
  arcs: <path d="M31 57q7-10 14 0M55 57q7-10 14 0" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" />,
};
const TOPS: Readonly<Record<BotFace['top'], ReactNode>> = {
  dome: <><path d="M50 24v-9" stroke="#fff" strokeWidth="4" strokeLinecap="round" /><circle cx="50" cy="12" r="5" fill="#fff" /></>,
  ears: <><rect x="12" y="44" width="8" height="20" rx="4" fill="#fff" fillOpacity=".85" /><rect x="80" y="44" width="8" height="20" rx="4" fill="#fff" fillOpacity=".85" /></>,
  flat: <rect x="36" y="18" width="28" height="6" rx="3" fill="#fff" fillOpacity=".85" />,
};

/** A square picture, steady by the bot's key, with the page's round mark in its cut corner. */
export function BotPicture({ bot, size }: { bot: ConversationBot; size: number }): JSX.Element {
  const face: BotFace = botFace(bot.key);
  const fill: string = useId();
  return (
    <span className="al-bot" style={{ ['--s' as string]: `${size}px` }} data-testid="app-look-bot">
      <svg className="pic" viewBox="0 0 100 100" aria-hidden="true">
        <defs><linearGradient id={fill} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={face.from} /><stop offset="1" stopColor={face.to} /></linearGradient></defs>
        <rect width="100" height="100" fill={`url(#${fill})`} /><circle cx="82" cy="14" r="30" fill="#fff" fillOpacity=".16" />
        {TOPS[face.top]}
        <rect x="20" y="28" width="60" height="50" rx="20" fill="#fff" fillOpacity=".92" /><rect x="26" y="40" width="48" height="28" rx="14" fill="#1b1533" />
        <g fill="#fff">{EYES[face.eyes]}</g><rect x="42" y="84" width="16" height="16" fill="#fff" fillOpacity=".5" />
      </svg>
      <span className="mark"><svg viewBox="0 0 24 24" aria-hidden="true">{ICONS.bot}</svg></span>
      <span className="al-sr">Bot. </span>
    </span>
  );
}

export const Landscape: NamedExoticComponent = memo(function Landscape(): JSX.Element {
  const { contours, ridges } = landscapePaths();
  return (
    <div className="al-landscape" data-testid="app-look-landscape">
      <svg viewBox={LANDSCAPE_BOX} preserveAspectRatio="none" aria-hidden="true">
        {contours.map((d: string, i: number): JSX.Element => <path key={`c${i}`} className="contour" d={d} />)}
        {ridges.map((d: string, i: number): JSX.Element => <path key={i} className={`r${i + 1}`} d={d} />)}
      </svg>
    </div>
  );
});
