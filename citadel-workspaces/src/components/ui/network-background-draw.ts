/**
 * Paints one frame of the network background onto a 2D canvas: the links first, then the points,
 * hubs with a glow. What to paint comes from lib/network-background (the field, its links, the
 * quiet column and the palette); this file only turns it into canvas calls.
 */
import { fieldLinks, quietFactor, type FieldLink, type FieldNode, type FieldSize } from '@/lib/network-background/network-field';
import { withAlpha, type NetworkPalette } from '@/lib/network-background/network-palette';

/** Beyond the text column the network reaches full strength over this distance. */
const QUIET_RAMP_PX: number = 160;
const HUB_GROWTH_PX: number = 1.2;

export interface NetworkFrame {
  nodes: readonly FieldNode[];
  size: FieldSize;
  palette: NetworkPalette;
  quietColumnPx: number;
}

export function drawNetwork(ctx: CanvasRenderingContext2D, frame: NetworkFrame): void {
  const { nodes, size, palette, quietColumnPx } = frame;
  const { strength } = palette;
  const quietAt = (x: number): number => quietFactor(x, size, quietColumnPx, strength.quiet, QUIET_RAMP_PX);
  ctx.clearRect(0, 0, size.width, size.height);
  ctx.lineWidth = 1;
  const links: FieldLink[] = fieldLinks(nodes);
  for (const link of links) {
    ctx.strokeStyle = withAlpha(palette.line, strength.line * link.strength * quietAt((link.a.x + link.b.x) / 2));
    ctx.beginPath();
    ctx.moveTo(link.a.x, link.a.y);
    ctx.lineTo(link.b.x, link.b.y);
    ctx.stroke();
  }
  for (const node of nodes) {
    const quiet: number = quietAt(node.x);
    if (node.hub) {
      ctx.fillStyle = withAlpha(palette.hub, strength.hub * quiet);
      ctx.shadowColor = withAlpha(palette.hub, 0.8 * quiet);
      ctx.shadowBlur = strength.glowPx;
    } else {
      ctx.fillStyle = withAlpha(palette.node, strength.node * quiet);
    }
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.hub ? node.radius + HUB_GROWTH_PX : node.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }
}
