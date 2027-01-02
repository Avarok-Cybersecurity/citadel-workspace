/** The one set of meters of this page's apps: what starts them (page-runtime.ts) puts them in, the Task Manager asks. Apart from both, so that neither loads the other. */
import { AppMeters } from '../host/app-meters';

export const pageAppMeters: AppMeters = new AppMeters({
  now: (): number => performance.now(),
  after: (ms: number, fire: () => void): (() => void) => {
    const id: ReturnType<typeof setTimeout> = setTimeout(fire, ms);
    return (): void => clearTimeout(id);
  },
});
