/**
 * "Report a Bug" where a person finds it: the account menu of the real app shell, with the form it
 * opens. The page names a control plane, as the hosted site does; the check answers for it.
 */
import { BugReportHost } from '@/components/bug-report/BugReportHost';
import { CONTROL_PLANE_META } from '@/lib/onboarding/control-plane-config';
import { InApp } from './scenarios-mobile-app.jsx';

function Hosted({ children }) {
  if (document.querySelector(`meta[name="${CONTROL_PLANE_META}"]`) === null) {
    const meta = document.createElement('meta');
    meta.name = CONTROL_PLANE_META;
    meta.content = '/api';
    document.head.append(meta);
  }
  return children;
}

const Page = () => <InApp><p className="p-4">A workspace</p><BugReportHost /></InApp>;

export const REPORT_A_BUG_SCENARIOS = {
  'report-a-bug': () => <Hosted><Page /></Hosted>,
  'report-a-bug-self-hosted': Page,
};
