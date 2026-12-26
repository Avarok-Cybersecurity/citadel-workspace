import { useSyncExternalStore } from 'react';
import { getPrivacySettings, onPrivacySettingsChanged } from '@/lib/privacy-settings';
import { writingAssistantOptOut } from '@/lib/writing-assistants';

const allowed = (): boolean => getPrivacySettings().allowWritingAssistants;

/**
 * What to spread on a text box so writing assistants stay out unless this device allows them; live,
 * so a change reaches the boxes on the screen. A box that always holds a secret spreads
 * `WRITING_ASSISTANT_OPT_OUT` instead.
 */
export function useWritingAssistantOptOut({ secret }: { secret: boolean }): ReturnType<typeof writingAssistantOptOut> {
  return writingAssistantOptOut({ allowed: useSyncExternalStore(onPrivacySettingsChanged, allowed), secret });
}
