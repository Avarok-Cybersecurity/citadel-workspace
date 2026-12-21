/**
 * The volunteer story, drawn as a function of time t in [0, 1) on a 560 x 300 canvas. Original art.
 *
 * 1. Alice cannot reach Charlie: a wall blocks the direct line, so their sealed packets crowd
 *    through the workspace server, whose load meter climbs into the red.
 * 2. Bob turns on Volunteer Mode: a green heart, and green links to Alice and Charlie.
 * 3. The packets go Alice -> Bob -> Charlie and back, still locked: Bob carries what he cannot
 *    open. The server's meter falls to green; Alice and Charlie are ticked as connected.
 * 4. Alice and Charlie volunteer too, and everyone is linked in green.
 * 5. It eases back to the start, so the loop has no seam.
 *
 * A classic script: render-volunteer-gif.mjs loads it into a page and calls drawVolunteerScene.
 */
(() => {
  const W = 560; const H = 300;
  const C = {
    bg: '#0f1424', grid: '#1b2238', line: '#3a4566', text: '#e6e9f2', dim: '#97a0b8',
    wall: '#e0565b', packet: '#8b7cf6', lock: '#ffffff', green: '#34d399', amber: '#f5a524', red: '#ef4444',
    alice: '#f472b6', bob: '#38bdf8', charlie: '#fbbf24', server: '#c7cde0',
  };
  const P = { server: [280, 74], alice: [92, 172], charlie: [468, 172], bob: [280, 238] };
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const ease = (x) => { const c = clamp(x); return c * c * (3 - 2 * c); };
  const span = (t, a, b) => ease((t - a) / (b - a));
  const lerp = (a, b, k) => a + (b - a) * k;
  const along = (path, k) => {
    const lens = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1]));
    let d = clamp(k) * lens.reduce((s, l) => s + l, 0);
    for (let i = 0; i < lens.length; i += 1) {
      if (d <= lens[i] || i === lens.length - 1) { const f = lens[i] === 0 ? 0 : d / lens[i]; return [lerp(path[i][0], path[i + 1][0], f), lerp(path[i][1], path[i + 1][1], f)]; }
      d -= lens[i];
    }
    return path[path.length - 1];
  };

  function line(ctx, a, b, colour, width, alpha = 1, dash = []) {
    ctx.save(); ctx.globalAlpha = alpha; ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.restore();
  }

  function packet(ctx, [x, y], alpha = 1) {
    ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = C.packet;
    ctx.beginPath(); ctx.roundRect(x - 8, y - 5, 16, 12, 3); ctx.fill();
    ctx.strokeStyle = C.lock; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.arc(x, y - 5, 3.6, Math.PI, 0); ctx.stroke();
    ctx.fillStyle = C.lock; ctx.fillRect(x - 1, y - 1, 2, 4); ctx.restore();
  }

  function heart(ctx, [x, y], scale) {
    if (scale <= 0.01) return;
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale); ctx.fillStyle = C.green; ctx.strokeStyle = C.bg; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(0, 6);
    ctx.bezierCurveTo(-11, -2, -7, -12, 0, -6); ctx.bezierCurveTo(7, -12, 11, -2, 0, 6);
    ctx.closePath(); ctx.stroke(); ctx.fill(); ctx.restore();
  }

  function tick(ctx, [x, y], scale) {
    if (scale <= 0.01) return;
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    ctx.fillStyle = C.green; ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = C.bg; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(-3.5, 0); ctx.lineTo(-1, 2.8); ctx.lineTo(3.8, -2.6); ctx.stroke(); ctx.restore();
  }

  function person(ctx, at, colour, name, glow) {
    const [x, y] = at;
    if (glow > 0.01) { ctx.save(); ctx.globalAlpha = 0.35 * glow; ctx.fillStyle = C.green; ctx.beginPath(); ctx.arc(x, y, 34, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
    ctx.fillStyle = colour; ctx.beginPath(); ctx.arc(x, y, 25, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = C.bg; ctx.beginPath(); ctx.arc(x, y - 6, 8, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x, y + 13, 13, 9, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = C.text; ctx.font = '600 13px Inter'; ctx.textAlign = 'center'; ctx.fillText(name, x, y + 44);
  }

  function server(ctx, load, glow) {
    const [x, y] = P.server;
    if (glow > 0.01) { ctx.save(); ctx.globalAlpha = 0.3 * glow; ctx.fillStyle = C.red; ctx.beginPath(); ctx.roundRect(x - 42, y - 34, 84, 68, 16); ctx.fill(); ctx.restore(); }
    ctx.fillStyle = C.server; ctx.beginPath(); ctx.roundRect(x - 32, y - 25, 64, 50, 8); ctx.fill();
    for (let i = 0; i < 3; i += 1) {
      ctx.fillStyle = C.bg; ctx.fillRect(x - 24, y - 17 + i * 14, 34, 7);
      ctx.fillStyle = load > 0.6 ? C.red : C.green; ctx.beginPath(); ctx.arc(x + 20, y - 13.5 + i * 14, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = C.dim; ctx.font = '600 12px Inter'; ctx.textAlign = 'left'; ctx.fillText('Server load', x + 46, y - 6);
    ctx.fillStyle = C.grid; ctx.beginPath(); ctx.roundRect(x + 46, y + 2, 92, 9, 4.5); ctx.fill();
    ctx.fillStyle = load > 0.6 ? C.red : load > 0.4 ? C.amber : C.green;
    ctx.beginPath(); ctx.roundRect(x + 46, y + 2, Math.max(9, 92 * load), 9, 4.5); ctx.fill();
  }

  function wall(ctx, alpha) {
    const [x, y] = [280, 172];
    ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = C.wall;
    for (let r = 0; r < 4; r += 1) for (let c = 0; c < 2; c += 1) ctx.fillRect(x - 13 + c * 13 + (r % 2) * 6 - 3, y - 20 + r * 10, 11, 8);
    ctx.restore();
  }

  function caption(ctx, text, alpha) {
    if (alpha <= 0.01) return;
    ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = C.text; ctx.font = '600 14px Inter'; ctx.textAlign = 'left';
    ctx.fillText(text, 20, 30); ctx.restore();
  }

  /** k in [0,1): a stream of packets along `path`, `n` at once, fading in and out at its ends. */
  function stream(ctx, path, k, n, alpha) {
    if (alpha <= 0.01) return;
    for (let i = 0; i < n; i += 1) { const f = (k + i / n) % 1; packet(ctx, along(path, f), alpha * Math.min(1, f * 6, (1 - f) * 6)); }
  }

  window.drawVolunteerScene = (ctx, t) => {
    const bob = span(t, 0.27, 0.35);
    const others = span(t, 0.66, 0.74);
    const back = span(t, 0.9, 0.99);
    const volunteers = bob * (1 - back);
    const everyone = others * (1 - back);
    const viaServer = (1 - span(t, 0.33, 0.42)) + back;
    const viaBob = span(t, 0.36, 0.42) * (1 - back);
    const load = lerp(lerp(0.66, 0.92, span(t, 0, 0.28)), 0.18, span(t, 0.4, 0.6)) * (1 - back) + 0.66 * back;
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = C.grid;
    for (let gx = 20; gx < W; gx += 28) for (let gy = 20; gy < H; gy += 28) ctx.fillRect(gx, gy, 2, 2);

    line(ctx, P.alice, P.server, C.line, 3); line(ctx, P.charlie, P.server, C.line, 3);
    line(ctx, P.alice, P.charlie, C.wall, 2.5, 0.8 * (1 - everyone * 0.6), [6, 7]);
    line(ctx, P.alice, P.bob, C.green, 4, volunteers); line(ctx, P.charlie, P.bob, C.green, 4, volunteers);
    line(ctx, P.alice, P.server, C.green, 3, everyone * 0.8); line(ctx, P.charlie, P.server, C.green, 3, everyone * 0.8);
    wall(ctx, 1 - everyone * 0.6);

    const k = (t * 4) % 1;
    stream(ctx, [P.alice, P.server, P.charlie], k, 3, Math.min(1, viaServer));
    stream(ctx, [P.charlie, P.server, P.alice], (k + 0.5) % 1, 3, Math.min(1, viaServer));
    stream(ctx, [P.alice, P.bob, P.charlie], k, 3, viaBob);
    stream(ctx, [P.charlie, P.bob, P.alice], (k + 0.5) % 1, 3, viaBob);

    server(ctx, load, span(t, 0.12, 0.28) * (1 - span(t, 0.4, 0.5)));
    person(ctx, P.alice, C.alice, 'Alice', everyone);
    person(ctx, P.charlie, C.charlie, 'Charlie', everyone);
    person(ctx, P.bob, C.bob, 'Bob', volunteers);
    heart(ctx, [P.bob[0] + 20, P.bob[1] - 20], volunteers * (1 + 0.25 * Math.sin(Math.PI * span(t, 0.27, 0.33))));
    heart(ctx, [P.alice[0] + 20, P.alice[1] - 20], everyone);
    heart(ctx, [P.charlie[0] + 20, P.charlie[1] - 20], everyone);
    const linked = span(t, 0.46, 0.52) * (1 - back);
    tick(ctx, [P.alice[0] - 20, P.alice[1] - 20], linked);
    tick(ctx, [P.charlie[0] - 20, P.charlie[1] - 20], linked);

    caption(ctx, 'No direct path: everything crowds the server', 1 - span(t, 0.24, 0.28) + span(t, 0.95, 0.99));
    caption(ctx, 'Bob volunteers: sealed packets pass through him', span(t, 0.3, 0.34) * (1 - span(t, 0.6, 0.64)));
    caption(ctx, 'Everyone helps, and the server breathes', span(t, 0.68, 0.72) * (1 - span(t, 0.88, 0.92)));
  };
})();
