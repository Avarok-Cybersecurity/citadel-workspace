import { describe, expect, it } from 'vitest';
import {
  awaitsDelivery,
  NOT_DELIVERED_AFTER_MS,
  NOT_DELIVERED_LABEL,
  overdueAt,
  SENT_LABEL,
  sentLabel
} from '../delivery-wait';

const SENT_AT: number = 1_790_000_000_000;

describe('a direct message waiting for its receipt', () => {
  it('reads as on its way while a receipt could still be coming', () => {
    expect(sentLabel(SENT_AT, SENT_AT + NOT_DELIVERED_AFTER_MS - 1)).toBe(SENT_LABEL);
    expect(awaitsDelivery('sent', SENT_AT, SENT_AT + 1_000)).toBe(false);
  });

  // The owner's "Sup?": three days on one tick, labelled "Sent to server".
  it('says it has not arrived once the receipt is overdue', () => {
    const threeDays: number = 3 * 24 * 60 * 60 * 1000;
    expect(sentLabel(SENT_AT, SENT_AT + threeDays)).toBe(NOT_DELIVERED_LABEL);
    expect(awaitsDelivery('sent', SENT_AT, SENT_AT + NOT_DELIVERED_AFTER_MS)).toBe(true);
  });

  it('never applies to a message that has a receipt, or failed', () => {
    for (const status of ['pending', 'delivered', 'read', 'failed'] as const) {
      expect(awaitsDelivery(status, SENT_AT, SENT_AT + 10 * NOT_DELIVERED_AFTER_MS)).toBe(false);
      expect(overdueAt(status, SENT_AT)).toBeNull();
    }
    expect(overdueAt('sent', SENT_AT)).toBe(SENT_AT + NOT_DELIVERED_AFTER_MS);
  });
});
