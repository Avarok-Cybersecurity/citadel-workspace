/**
 * The agent says how many bits a second a link takes of the picture, and the
 * picture becomes the largest one that fits: at once when it must be smaller,
 * slowly when it may be larger.
 */
import { describe, expect, it } from 'vitest';
import { AUDIO_ONLY_RUNG, CLIMB_AFTER_MS, INITIAL_CONGESTION, QUALITY_LADDER, type CongestionState } from '../congestion';
import { MAX_CLIMB_AFTER_MS, PictureRates, applyRate, rungThatFits } from '../picture-rate';
import { SendEncoder } from '../send-encoder';

const FULL: number = 1_200_000;
const ALICE: bigint = 1n;
const BOB: bigint = 2n;

/** What an agent does: it says so every second, from `from` for `seconds`. */
function told(state: CongestionState, fits: number, from: number, seconds: number): CongestionState {
  let next: CongestionState = state;
  for (let s: number = 0; s <= seconds; s += 1) next = applyRate(next, fits, from + s * 1_000);
  return next;
}

describe('the picture that fits a link', () => {
  it('is the largest that takes less than the link does, and none when even the smallest is too large', () => {
    expect(rungThatFits(2_000_000, FULL)).toBe(0);
    expect(rungThatFits(900_000, FULL)).toBe(1);
    expect(rungThatFits(100_000, FULL)).toBe(QUALITY_LADDER.length - 1);
    expect(rungThatFits(50_000, FULL)).toBe(AUDIO_ONLY_RUNG);
  });

  it('is taken at once when smaller, and one step at a time when larger', () => {
    const small: CongestionState = applyRate(INITIAL_CONGESTION, 4, 0);
    expect(small.rung).toBe(4);
    expect(told(small, 0, 0, CLIMB_AFTER_MS / 1_000 - 1).rung).toBe(4);
    expect(told(small, 0, 0, CLIMB_AFTER_MS / 1_000).rung).toBe(3);
    expect(told(small, 0, 0, 60).rung).toBe(0);
  });

  it('waits longer each time a larger one proves too large, up to a limit', () => {
    let state: CongestionState = applyRate(INITIAL_CONGESTION, 4, 0);
    let now: number = 0;
    const waits: number[] = [];
    for (let i: number = 0; i < 6; i += 1) {
      const since: number = now;
      while (state.rung === 4) { now += 1_000; state = applyRate(state, 3, now); }
      waits.push(now - since);
      now += 1_000;
      state = applyRate(state, 4, now);
    }
    for (let i: number = 1; i < waits.length; i += 1) expect(waits[i]).toBeGreaterThanOrEqual(waits[i - 1]);
    expect(waits[3]).toBeGreaterThan(waits[0] * 4);
    expect(waits[5]).toBeLessThanOrEqual(MAX_CLIMB_AFTER_MS + 1_000);
  });

  it('is that of the thinnest link, of those whose agent still says something', () => {
    const rates: PictureRates = new PictureRates();
    expect(rates.least(0)).toBeNull();
    rates.tell(ALICE, 300_000, 0);
    rates.tell(BOB, 800_000, 5_000);
    expect(rates.least(5_000)).toBe(300_000);
    expect(rates.least(9_000)).toBe(800_000);
    expect(rates.knows(ALICE, 9_000)).toBe(false);
  });
});

describe('an encoder whose agent says what the link takes', () => {
  const encoder = (paused: boolean[] = []): SendEncoder => new SendEncoder(() => undefined, (p) => paused.push(p), () => undefined);

  it('pauses the picture where none fits', () => {
    const paused: boolean[] = [];
    encoder(paused).linkTakes(ALICE, 40_000, 0);
    expect(paused).toEqual([true]);
  });

  it('does not go by the gaps this peer reports, nor by a clean link beside it', () => {
    const sending: SendEncoder = encoder();
    sending.linkTakes(ALICE, 100_000, 0);
    const rung: number = sending.getCongestion().rung;
    for (let i: number = 0; i < 10; i += 1) {
      sending.applyQualityReport('struggling', ALICE, 1_000);
      sending.applyQualityReport('clean', BOB, 1_000);
    }
    expect(sending.getCongestion().rung).toBe(rung);
    sending.applyQualityReport('struggling', BOB, 1_000);
    expect(sending.getCongestion().rung).toBe(rung + 1);
  });

  it('leaves a size the person chose alone', () => {
    const sending: SendEncoder = encoder();
    sending.setQuality('high');
    sending.linkTakes(ALICE, 40_000, 0);
    expect(sending.getCongestion().rung).toBe(0);
  });
});
