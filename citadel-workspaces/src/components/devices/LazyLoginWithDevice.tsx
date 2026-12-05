import { lazy, Suspense, type ComponentProps, type LazyExoticComponent } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import type { LoginWithDevice as LoginWithDeviceComponent } from './LoginWithDevice';

/** Loaded only when asked for, so the sign-in page's first load carries none of it. */
const LoginWithDevice: LazyExoticComponent<typeof LoginWithDeviceComponent> = lazy(() => import('./LoginWithDevice').then((m) => ({ default: m.LoginWithDevice })));

export function LazyLoginWithDevice(props: ComponentProps<typeof LoginWithDeviceComponent>): JSX.Element {
  return (
    <Suspense fallback={<Card className="w-full max-w-md"><CardContent className="pt-6"><p role="status" className="text-sm">Loading…</p></CardContent></Card>}>
      <LoginWithDevice {...props} />
    </Suspense>
  );
}
