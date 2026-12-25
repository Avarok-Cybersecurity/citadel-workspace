/**
 * Changes the notification designer makes to a rule set (lib/push/wake-display.ts), each giving a
 * new set and leaving the old one as it was, so a refused save can put the old one back.
 */
import type { KindRule, SenderRule, WakeKind, WakeRules, WakeShow } from './wake-display';

export function withKind(rules: WakeRules, kind: WakeKind, change: Partial<KindRule>): WakeRules {
  return { ...rules, kinds: { ...rules.kinds, [kind]: { ...rules.kinds[kind], ...change } } };
}

export function withKindShown(rules: WakeRules, kind: WakeKind, part: keyof WakeShow, on: boolean): WakeRules {
  return withKind(rules, kind, { show: { ...rules.kinds[kind].show, [part]: on } });
}

/**
 * `rule` null takes the sender's own rule away. Adding one past `maxSenders` is refused: the
 * worker reads a set that names more as no rules at all.
 */
export function withSender(rules: WakeRules, sender: string, rule: SenderRule | null, maxSenders: number): WakeRules {
  const senders: Record<string, SenderRule> = { ...rules.senders };
  if (rule === null) {
    delete senders[sender];
  } else {
    if (!(sender in senders) && Object.keys(senders).length >= maxSenders) {
      throw new Error(`At most ${maxSenders} people can have their own rule.`);
    }
    senders[sender] = rule;
  }
  return { ...rules, senders };
}

