/** A group invitation on the device: who shows it, and what it may say with message previews off. */
import { describe, expect, it } from 'vitest';
import { osContent } from '../os-preview';
import { notificationOwner, type AgentNotices } from '../owner';
import { NotificationType } from '../types';

const INVITE: Parameters<typeof osContent>[0] = { type: NotificationType.GROUP_INVITE, title: 'ada invited you to "Layoffs"', content: 'Join to read and write in it, or decline.', senderName: 'ada', data: { groupId: '9:1' } };
const agent = (notifierAttached: boolean): AgentNotices => ({ notifierAttached, appNotices: true });

describe('an invitation on the device', () => {
  it('says who, and never the group’s name, unless previews are on', () => {
    expect(osContent(INVITE, 'SenderOnly').title).toBe('ada invited you to a group');
    expect(osContent(INVITE, 'Text').title).toBe('ada invited you to "Layoffs"');
  });

  it('is shown once: by the agent where it shows notifications, else by the browser', () => {
    expect(notificationOwner(INVITE, agent(true))).toBe('agent');
    expect(notificationOwner(INVITE, agent(false))).toBe('browser');
  });
});
