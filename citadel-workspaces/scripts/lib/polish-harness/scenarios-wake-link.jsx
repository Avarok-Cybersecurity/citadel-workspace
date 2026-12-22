/** What a wake notice's link says when it can no longer be opened (lib/share/resolve-pending-redirect.ts). */
import { useEffect } from 'react';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { UNAVAILABLE_COPY } from '@/lib/share/resolve-pending-redirect';
import { showUnavailable } from '@/lib/share/resolve-here';

function ExpiredWakeLink() {
  useEffect(() => {
    showUnavailable(UNAVAILABLE_COPY.wakeExpired);
    return () => { toast.dismiss(); };
  }, []);
  return <Toaster />;
}

export const WAKE_LINK_SCENARIOS = {
  'wake-link-expired-toast': ExpiredWakeLink,
};
