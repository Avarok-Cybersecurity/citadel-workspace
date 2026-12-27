import { SCREENSHOT_ALERT_LIMITS } from '@/lib/p2p/screenshot-detection';
import { useState, useEffect } from 'react';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { OnlineStatusRow, ProfileVisibilityRow, StrangerRequestsRow } from './PrivacyServerRows';
import { NotificationPreviewRow } from './NotificationPreviewRow';
import { AutoConnectRow } from './AutoConnectRow';
import { DiagnosticsPrivacySection } from './DiagnosticsPrivacySection';
import { WritingAssistantsRow } from './WritingAssistantsRow';
import { telemetryApi } from '@/lib/telemetry/telemetry-api';
import {
  getPrivacySettings,
  savePrivacySettings,
  type PrivacySettings,
} from '@/lib/privacy-settings';
import { SETTING_GROUP_HEADING, SETTING_ROW } from './setting-row';

/**
 * The settings themselves live in `@/lib/privacy-settings`, which is what the
 * send paths read. This tab used to own them outright — writing localStorage and
 * dispatching an event nothing listened to — so every switch here was inert.
 */


export function PrivacySettingsTab(): JSX.Element {
  const [settings, setSettings] = useState<PrivacySettings>(getPrivacySettings);

  useEffect(() => {
    savePrivacySettings(settings);
  }, [settings]);

  const update = <K extends keyof PrivacySettings>(key: K, value: PrivacySettings[K]): void => {
    setSettings(prev => ({ ...prev, [key]: value }));
  };

  return (
    <div>
      {/* Visibility */}
      <div>
        <h2 className={SETTING_GROUP_HEADING}>Visibility</h2>

        <OnlineStatusRow
          shows={settings.showOnlineStatus}
          onLocalChange={(v: boolean) => update('showOnlineStatus', v)}
        />

        <ProfileVisibilityRow />
      </div>

      {/* Messaging Privacy */}
      <div>
        <h2 className={SETTING_GROUP_HEADING}>Messaging</h2>

        <div className={SETTING_ROW}>
          <div className="min-w-0">
            <Label htmlFor="typing-indicators" className="text-sm font-medium">Typing indicators</Label>
            <p className="text-xs text-muted-foreground">Show when you are typing a message.</p>
          </div>
          <Switch id="typing-indicators"
            checked={settings.showTypingIndicators}
            onCheckedChange={(v) => update('showTypingIndicators', v)}
          />
        </div>

        <div className={SETTING_ROW}>
          <div className="min-w-0">
            <Label htmlFor="read-receipts" className="text-sm font-medium">Read receipts</Label>
            <p className="text-xs text-muted-foreground">Let others see when you have read their messages.</p>
          </div>
          <Switch id="read-receipts"
            checked={settings.sendReadReceipts}
            onCheckedChange={(v) => update('sendReadReceipts', v)}
          />
        </div>

        <div className={SETTING_ROW}>
          <div className="min-w-0">
            <Label htmlFor="link-previews" className="text-sm font-medium">Link previews</Label>
            <p className="text-xs text-muted-foreground">When you write a link in a direct chat, the Citadel Agent on your computer opens the page and sends its title and picture with your message. The site sees your computer, and never the people you write to.</p>
          </div>
          <Switch id="link-previews"
            checked={settings.previewLinks}
            onCheckedChange={(v) => update('previewLinks', v)}
          />
        </div>

        <NotificationPreviewRow />
      </div>

      <div>
        <h2 className={SETTING_GROUP_HEADING}>What you type</h2>
        <WritingAssistantsRow allowed={settings.allowWritingAssistants} onChange={(v: boolean) => update('allowWritingAssistants', v)} />
      </div>

      {/* Access Control */}
      <div>
        <h2 className={SETTING_GROUP_HEADING}>Access control</h2>

        <AutoConnectRow />

        <StrangerRequestsRow
          accepts={settings.acceptRequestsFromStrangers}
          onLocalChange={(v: boolean) => update('acceptRequestsFromStrangers', v)}
        />

        <div className={SETTING_ROW}>
          <div className="min-w-0">
            <Label htmlFor="screenshot-alerts" className="text-sm font-medium">Screenshot alerts</Label>
            <p className="text-xs text-muted-foreground">Get notified in a chat when the other person may have taken a screenshot.</p>
            <p className="text-xs text-warning-emphasis mt-1">{SCREENSHOT_ALERT_LIMITS}</p>
          </div>
          <Switch id="screenshot-alerts"
            checked={settings.notifyOnScreenshot}
            onCheckedChange={(v) => update('notifyOnScreenshot', v)}
          />
        </div>
      </div>

      <DiagnosticsPrivacySection api={telemetryApi} />
    </div>
  );
}
