import { strict as assert } from 'node:assert';

/**
 * The typing pill's dots, under each motion the app has: Full runs a staggered wave (three running
 * animations, 1.2s, delays apart, a lift that differs between dots at one instant); Lite a gentler
 * opacity-only pulse; reduced motion (the OS setting) three still dots and the word "typing".
 * The motion comes from the run (run-checks: reducedMotion and the lite-motion class).
 */
async function theTypingDotsMoveAsTheMotionAllows({ page, url }) {
  await page.goto(url('chat-header-typing'));
  await page.locator('[data-testid="chat-typing-pill"][data-typing="true"]').waitFor();
  const m = await page.evaluate(async () => {
    const pill = document.querySelector('[data-testid="chat-typing-pill"]');
    const dots = [...pill.querySelectorAll('.typing-dot')];
    // Half a loop in, so every dot's delay has passed and they are at different phases.
    await new Promise((r) => setTimeout(r, 700));
    const anims = dots.map((d) => d.getAnimations().filter((a) => a.playState === 'running'));
    return {
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      lite: document.documentElement.classList.contains('lite-motion'),
      names: anims.map((a) => a.map((x) => x.animationName)),
      durations: anims.map((a) => a.map((x) => x.effect.getTiming().duration)),
      delays: anims.map((a) => a.map((x) => x.effect.getTiming().delay)),
      lifts: dots.map((d) => new DOMMatrix(getComputedStyle(d).transform).m42),
      word: getComputedStyle(pill.querySelector('.typing-word')).display !== 'none',
    };
  });
  if (m.reduced) {
    assert.ok(m.names.every((a) => a.length === 0), `reduced motion: the dots still animate (${JSON.stringify(m.names)})`);
    assert.ok(m.word, 'reduced motion: the word "typing" is not shown beside the still dots');
    return;
  }
  assert.ok(!m.word, 'the word is shown while the dots move');
  const want = m.lite ? 'typing-pulse' : 'typing-wave';
  assert.ok(m.names.every((a) => a.length === 1 && a[0] === want), `${m.lite ? 'Lite' : 'Full'}: dots run ${JSON.stringify(m.names)}, not one ${want} each`);
  assert.ok(new Set(m.delays.map((d) => d[0])).size === 3, `the dots are not staggered (${JSON.stringify(m.delays)})`);
  if (m.lite) {
    assert.ok(m.lifts.every((y) => y === 0), `Lite: a dot moves (${m.lifts})`);
  } else {
    assert.ok(m.durations.every((d) => d[0] === 1200), `Full: a loop is not 1.2s (${JSON.stringify(m.durations)})`);
    assert.ok(new Set(m.lifts.map((y) => y.toFixed(2))).size > 1 && m.lifts.every((y) => y <= 0 && y >= -3), `Full: the dots are not a wave (${m.lifts})`);
  }
}

export const TYPING_PILL_CHECKS = { theTypingDotsMoveAsTheMotionAllows };
