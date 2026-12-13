import React from 'react';
import { ChevronRight } from 'lucide-react';

/**
 * A collapsed section of the connection dialog: Technical details, the install steps, Advanced
 * setup. Native details/summary, so it is closed until asked and needs no state of its own.
 *
 * The chevron is not decoration: a `summary` laid out as flex loses its native marker, and
 * without one it reads as an inert line. min-h-[24px]: the summary is the target, and a bare line
 * of text falls under the 24px WCAG 2.2 floor.
 */
export const ConnectionDisclosure: React.FC<{ label: string; testId: string; children: React.ReactNode }> = ({ label, testId, children }) => (
  <details className="group w-full min-w-0" data-testid={testId}>
    <summary className="inline-flex min-h-[24px] cursor-pointer items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground max-sm:text-[14px] [&::-webkit-details-marker]:hidden">
      <ChevronRight className="h-[14px] w-[14px] shrink-0 transition-transform motion-reduce:transition-none group-open:rotate-90" aria-hidden="true" />
      {label}
    </summary>
    <div className="mt-2 min-w-0 text-left text-[13px]">{children}</div>
  </details>
);

/** The raw error, where a bug report can find it: monospace, never red. */
export const TechnicalDetails: React.FC<{ text: string }> = ({ text }) => (
  <ConnectionDisclosure label="Technical details" testId="connection-technical-details">
    <p className="break-words rounded-lg bg-muted px-3 py-2.5 font-mono text-[12px] leading-[17px] text-muted-foreground">{text}</p>
  </ConnectionDisclosure>
);
