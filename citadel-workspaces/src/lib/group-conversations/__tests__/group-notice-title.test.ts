import { describe, it, expect } from 'vitest';
import { groupNoticeTitle, UNNAMED_GROUP_MESSAGE } from '../group-notice-title';

describe('a group message notification title', () => {
  it('says who wrote it and where', () => {
    expect(groupNoticeTitle('Ana', 'Design')).toBe('Ana in Design');
  });

  it('says who alone where the group has no name', () => {
    expect(groupNoticeTitle('Ana', undefined)).toBe('Ana');
    expect(groupNoticeTitle('Ana', '  ')).toBe('Ana');
  });

  it('says where when nobody can name the sender', () => {
    expect(groupNoticeTitle(undefined, 'Design')).toBe('New message in Design');
    expect(groupNoticeTitle('', 'Design')).toBe('New message in Design');
  });

  it('falls back to the generic line only when neither is known', () => {
    expect(groupNoticeTitle(undefined, undefined)).toBe(UNNAMED_GROUP_MESSAGE);
  });
});
