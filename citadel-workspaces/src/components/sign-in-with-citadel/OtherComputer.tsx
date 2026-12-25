/**
 * A sign-in link opened where the person's identity is not: which computer to use instead, and the
 * link again to take there. The link is no secret (sign-in-with-citadel.md §1): it holds the hash of
 * the verifier the terminal keeps.
 */
import { MonitorSmartphone } from 'lucide-react';
import { LinkField } from '@/components/share/LinkField';

export function OtherComputer({ href, found }: { href: string; found: string }): JSX.Element {
  return (
    <section aria-labelledby="sign-in-other-title" className="space-y-3 rounded-md border border-border p-4" data-testid="sign-in-other-computer">
      <div className="flex items-start gap-3">
        <MonitorSmartphone className="mt-0.5 h-5 w-5 shrink-0 text-primary-accent" aria-hidden="true" />
        <div>
          <h2 id="sign-in-other-title" className="text-lg font-semibold">Open this link on the computer that holds your identity</h2>
          <p className="text-sm text-muted-foreground">
            {found} If you already have a Citadel identity, open this same link in a browser on the computer where you created it.
          </p>
        </div>
      </div>
      <LinkField url={href} label="Sign-in link" testId="sign-in-link" />
    </section>
  );
}
