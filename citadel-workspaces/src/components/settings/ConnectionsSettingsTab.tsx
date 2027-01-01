import { Trace } from '@/components/loading/Trace';
import { PanelLoader } from '@/components/loading/PanelLoader';
import { useState, useEffect } from 'react';
import { describeFailure } from '@/lib/failure-message';
import { debugLog } from '@/lib/debug-config';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { p2pRegistrationService } from '@/lib/p2p-registration-service';
import { runAsyncSetup } from '@/lib/utils/async-utils';
import { SETTING_ROW } from './setting-row';
import { PeerRelayConsentSection } from './PeerRelayConsentSection';
import { getCurrentCid } from '@/lib/p2p/current-cid';

export function ConnectionsSettingsTab(): JSX.Element {
  const { toast } = useToast();
  const [autoAcceptRegistrations, setAutoAcceptRegistrations] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingAutoAccept, setSavingAutoAccept] = useState(false);

  useEffect(() => {
    runAsyncSetup(loadSettings);
  }, []);

  const loadSettings = async (): Promise<void> => {
    setLoading(true);
    try {
      setAutoAcceptRegistrations(await p2pRegistrationService.getAutoAcceptSetting());
    } catch (error) {
      debugLog('ConnectionsSettingsTab', 'Failed to load connection settings:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleAutoAcceptChange = async (checked: boolean): Promise<void> => {
    setAutoAcceptRegistrations(checked);
    setSavingAutoAccept(true);
    try {
      await p2pRegistrationService.setAutoAcceptSetting(checked);
      toast({
        title: 'Settings saved',
        description: `Connection requests are ${checked ? 'accepted automatically' : 'shown to you first'}`,
      });
    } catch (error) {
      debugLog('ConnectionsSettingsTab', 'Failed to update auto-accept preference:', error);
      setAutoAcceptRegistrations(!checked);
      toast({
        title: 'Failed to save',
        description: describeFailure(error, 'Could not save your preference'),
        variant: 'destructive',
      });
    } finally {
      setSavingAutoAccept(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <PanelLoader says="Loading your connections" />
      </div>
    );
  }

  return (
    <div>
      <div className={SETTING_ROW}>
        <div className="space-y-0.5 flex-1 mr-4">
          <Label htmlFor="auto-accept-registrations" className="text-foreground font-medium cursor-pointer">
            Accept connection requests automatically
          </Label>
          <p className="text-xs text-muted-foreground">
            Accept a connection request from someone new without asking you. People you are already connected with are always accepted.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {savingAutoAccept && <Trace className="h-4 w-4 text-muted-foreground" label="Saving" />}
          <Switch
            id="auto-accept-registrations"
            checked={autoAcceptRegistrations}
            onCheckedChange={handleAutoAcceptChange}
            disabled={savingAutoAccept}
          />
        </div>
      </div>
      <PeerRelayConsentSection resolveCid={getCurrentCid} />
    </div>
  );
}

