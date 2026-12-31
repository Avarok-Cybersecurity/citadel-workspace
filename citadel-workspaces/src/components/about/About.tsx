import { AboutPanel } from './AboutPanel';
import { PAGE_ABOUT_PORTS } from './about-ports';

/** The About page as the app shows it: a section of Settings, and a window on the desktop. */
export function About(): JSX.Element {
  return <AboutPanel ports={PAGE_ABOUT_PORTS} />;
}
