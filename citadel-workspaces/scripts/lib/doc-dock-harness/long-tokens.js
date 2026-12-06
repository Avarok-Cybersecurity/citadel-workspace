/**
 * Messages holding a 64-hex hash, which has no place to break: the reader's own and a member's,
 * as text and as markdown, and a reply quoting one. The doc-dock check measures each bubble's text
 * inside its bubble and the bubble inside the conversation, at full width and docked.
 */
const CHANNEL = 'harness-channel';
export const HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const at = (minutes) => BigInt(new Date().setHours(9, minutes, 0, 0));
const message = (id, sender, name, content, minutes, extra) => ({
  id, group_id: CHANNEL, sender_id: sender, sender_name: name, message_type: 'Text', content, timestamp: at(minutes),
  reply_to: null, reply_count: 0, mentions: [], edited_at: null, ...extra,
});

export const LONG_TOKEN_MESSAGES = [
  message('hash-peer', 'ada', 'Ada Lovelace', HASH, 10, {}),
  message('hash-own', 'me', 'Me', HASH, 11, {}),
  message('hash-own-md', 'me', 'Me', `Pinned: **${HASH}**`, 12, { message_type: 'Markdown' }),
  message('hash-peer-md', 'ada', 'Ada Lovelace', `Build ${HASH}`, 13, { message_type: 'Markdown' }),
  message('hash-own-reply', 'me', 'Me', `Matches ${HASH}`, 14, { reply_to: 'hash-peer' }),
  message('hash-peer-reply', 'ada', 'Ada Lovelace', HASH, 15, { reply_to: 'hash-own' }),
];
