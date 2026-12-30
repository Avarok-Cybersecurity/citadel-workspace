/**
 * The agent says how many bits a second a link takes of the picture, and the
 * picture becomes the largest one that fits: at once when it must be smaller,
 * slowly when it may be larger.
 */
import { describe, expect, it } from 'vitest';
import { AUDIO_ONLY_RUNG, CLIMB_AFTER_MS, INITIAL_CONGESTION, MAX_CLIMB_AFTER_MS, QUALITY_LADDER, applyDrop, type CongestionState } from '../congestion';
import { PictureRates, applyRate, rungThatFits } from '../picture-rate';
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

  it('waits its turn again after frames were dropped, and longer when the last step up was why', () => {
    const smaller: CongestionState = applyDrop(told(INITIAL_CONGESTION, 0, 0, 4), 4_000);
    expect(smaller.rung).toBe(1);
    expect(told(smaller, 0, 5_000, 4).rung).toBe(1);
    const larger: CongestionState = told(smaller, 0, 5_000, 5);
    expect(larger.rung).toBe(0);
    const again: CongestionState = applyDrop(applyDrop(larger, 11_000), 12_000);
    expect(again.rung).toBe(2);
    expect(again.climbAfterMs).toBe(CLIMB_AFTER_MS * 2);
    expect(told(again, 0, 13_000, 9).rung).toBe(2);
    expect(told(again, 0, 13_000, 10).rung).toBe(1);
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

  describe('and which path carries the call', () => {
    /** Ten seconds of frames that go nowhere. */
    const allLost = (sending: SendEncoder, from: number): void => {
      for (let s: number = 0; s < 10; s += 1) sending.linkFellBehind(1, from + s * 1_000);
    };

    it('starts the picture on another path as a call does, whatever became of it on the last', () => {
      const paused: boolean[] = [];
      const sending: SendEncoder = encoder(paused);
      sending.linkRuns(ALICE, 'turn', [], 0);
      sending.linkTakes(ALICE, 40_000, 100);
      allLost(sending, 500);
      expect(sending.getCongestion().rung).toBe(AUDIO_ONLY_RUNG);
      sending.linkRuns(ALICE, 'direct', [], 30_000);
      expect(sending.getCongestion()).toEqual(INITIAL_CONGESTION);
      expect(paused).toEqual([true, false]);
    });

    it('does not start it again on a path it was just off on, however often the call returns there', () => {
      const sending: SendEncoder = encoder();
      sending.linkRuns(ALICE, 'direct', [], 0);
      allLost(sending, 0);
      sending.linkRuns(ALICE, 'turn', [], 10_000);
      allLost(sending, 10_000);
      for (const [path, now] of [['direct', 20_000], ['turn', 25_000], ['direct', 30_000]] as const) {
        sending.linkRuns(ALICE, path, [], now);
        expect(sending.getCongestion().rung).toBe(AUDIO_ONLY_RUNG);
      }
      sending.linkRuns(ALICE, 'turn', [], 90_000);
      expect(sending.getCongestion().rung).toBe(0);
    });

    it('says nothing new when it names the same path', () => {
      const sending: SendEncoder = encoder();
      sending.linkRuns(ALICE, 'direct', [], 0);
      sending.linkTakes(ALICE, 300_000, 40_000);
      const rung: number = sending.getCongestion().rung;
      sending.linkRuns(ALICE, 'direct', [], 41_000);
      expect(rung).toBeGreaterThan(0);
      expect(sending.getCongestion().rung).toBe(rung);
    });

    it('keeps to what the other links of the call take', () => {
      const sending: SendEncoder = encoder();
      sending.linkTakes(BOB, 300_000, 0);
      const rung: number = sending.getCongestion().rung;
      sending.linkTakes(ALICE, 40_000, 0);
      sending.linkRuns(ALICE, 'turn', [BOB], 1_000);
      expect(sending.getCongestion().rung).toBe(rung);
    });

    it('does not grow for a peer whose line is thin and whose agent tells no rate, however often another\'s path changes', () => {
      const paused: boolean[] = [];
      const sending: SendEncoder = encoder(paused);
      for (let i: number = 0; i < 3; i += 1) sending.applyQualityReport('struggling', BOB, 0);
      const thin: CongestionState = sending.getCongestion();
      expect(thin.rung).toBe(3);
      for (const [path, now] of [['turn', 1_000], ['direct', 5_000], ['turn', 9_000]] as const) {
        sending.linkRuns(ALICE, path, [BOB], now);
        expect(sending.getCongestion()).toEqual(thin);
      }
      allLost(sending, 10_000);
      expect(paused).toEqual([true]);
      sending.linkRuns(ALICE, 'direct', [BOB], 50_000);
      expect(paused).toEqual([true]);
      // Control: with nobody else in the call the same change starts it anew.
      sending.linkRuns(ALICE, 'turn', [], 90_000);
      expect(sending.getCongestion().rung).toBe(0);
    });

    it('goes by the others only while every one of them tells a rate', () => {
      const sending: SendEncoder = encoder();
      sending.linkTakes(ALICE, 40_000, 0);
      sending.linkTakes(BOB, 300_000, 0);
      sending.linkRuns(ALICE, 'turn', [BOB, 3n], 1_000);
      expect(sending.getCongestion().rung).toBe(AUDIO_ONLY_RUNG);
      sending.linkTakes(BOB, 300_000, 40_000);
      sending.linkRuns(ALICE, 'direct', [BOB], 40_000);
      expect(sending.getCongestion().rung).toBe(rungThatFits(300_000, 1_200_000));
    });
  });
});
