/** The Task Manager's own large icons, in one stroke; every other one is lucide's. */
import type { PageId } from '@/lib/desktop/task-manager/columns';

const PATHS: Readonly<Record<PageId, string>> = {
  mem: 'M7 7h10v10H7zM10 10h4v4h-4zM9 4v3M12 4v3M15 4v3M9 17v3M12 17v3M15 17v3M4 9h3M4 12h3M4 15h3M17 9h3M17 12h3M17 15h3',
  cpu: 'M3 12h4l2-6 4 12 2-6h6',
  disk: 'M5 6c0-1.1 3.1-2 7-2s7 .9 7 2v12c0 1.1-3.1 2-7 2s-7-.9-7-2zM5 6c0 1.1 3.1 2 7 2s7-.9 7-2M5 12c0 1.1 3.1 2 7 2s7-.9 7-2',
  net: 'M8 20V5M4 9l4-4 4 4M16 4v15M12 15l4 4 4-4',
  work: 'M12 9.500a2.500 2.500 0 1 0 0 5a2.500 2.500 0 0 0 0-5zM5 7a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM19 7a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM5 21a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM19 21a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM6.500 6.500l3.700 3.700M17.500 6.500l-3.700 3.700M6.500 17.500l3.700-3.700M17.500 17.500l-3.700-3.700',
  gpu: 'M3 7h17v9H3zM7 16v3M11 16v3M7 11.5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M14 10h3M14 13h3',
};
const DESKTOP: string = 'M4 5h16v11H4zM9 20h6M12 16v4';

export const Stroke = ({ d }: { d: string }): JSX.Element => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
export const PageIcon = ({ page }: { page: PageId }): JSX.Element => <Stroke d={PATHS[page]} />;
export const DesktopIcon = (): JSX.Element => <span aria-hidden="true" className="tm-plate-desk"><Stroke d={DESKTOP} /></span>;
