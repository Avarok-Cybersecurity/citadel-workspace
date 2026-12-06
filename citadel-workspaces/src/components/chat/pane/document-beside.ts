/**
 * Whether a chat shows a document beside its conversation, told to whatever frames the chat. A
 * room's tabs (office/tabs/NodeTabs) listen: while a document stands beside the conversation they
 * join the office header's row, so the page keeps its height for the document. Nothing listens
 * where nothing frames the chat that way (null): a direct chat or a group reports to no one.
 */
import { createContext, useContext, useEffect, type Context } from 'react';

export type ReportDocumentBeside = (beside: boolean) => void;

export const DocumentBesideContext: Context<ReportDocumentBeside | null> = createContext<ReportDocumentBeside | null>(null);

/** Reports `beside` to the frame listening, and that it is gone when the chat unmounts. */
export function useReportDocumentBeside(beside: boolean): void {
  const report: ReportDocumentBeside | null = useContext(DocumentBesideContext);
  useEffect((): (() => void) | undefined => {
    if (report === null) return undefined;
    report(beside);
    return (): void => report(false);
  }, [report, beside]);
}
