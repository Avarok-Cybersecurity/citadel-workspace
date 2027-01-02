/** The Task Manager's own six large icons, in one stroke; every other one is lucide's. */
import type { PageId } from '@/lib/desktop/task-manager/columns';

const PATHS: Readonly<Record<PageId, string>> = {
  mem: 'M7 7h10v10H7zM10 10h4v4h-4zM9 4v3M12 4v3M15 4v3M9 17v3M12 17v3M15 17v3M4 9h3M4 12h3M4 15h3M17 9h3M17 12h3M17 15h3',
  cpu: 'M3 12h4l2-6 4 12 2-6h6',
  disk: 'M5 6c0-1.1 3.1-2 7-2s7 .9 7 2v12c0 1.1-3.1 2-7 2s-7-.9-7-2zM5 6c0 1.1 3.1 2 7 2s7-.9 7-2M5 12c0 1.1 3.1 2 7 2s7-.9 7-2',
  net: 'M8 20V5M4 9l4-4 4 4M16 4v15M12 15l4 4 4-4',
  gpu: 'M3 7h17v9H3zM7 16v3M11 16v3M7 11.5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M14 10h3M14 13h3',
  work: 'M9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M3.5 5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M17.5 5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M3.5 19a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M17.5 19a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M6.2 6.1l3.9 4.1M17.8 6.1l-3.9 4.1M6.2 17.9l3.9-4.1M17.8 17.9l-3.9-4.1',
};
const DESKTOP: string = 'M4 5h16v11H4zM9 20h6M12 16v4';

const Stroke = ({ d }: { d: string }): JSX.Element => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
export const PageIcon = ({ page }: { page: PageId }): JSX.Element => <Stroke d={PATHS[page]} />;
export const DesktopIcon = (): JSX.Element => <span aria-hidden="true" className="tm-plate-desk"><Stroke d={DESKTOP} /></span>;
