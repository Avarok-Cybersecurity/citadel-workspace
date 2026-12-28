import type { JSX } from 'react';
import { useNavigate, useParams, type NavigateFunction } from 'react-router-dom';
import { HomeLink } from '@/components/first-screen/ScreenHeader';
import { SignedOutPage } from '@/components/first-screen/SignedOutPage';
import { LegalLinks } from '@/components/terms/LegalLinks';
import { LegalMarkdown } from '@/components/terms/LegalMarkdown';
import { documentFacts } from '@/components/terms/TermsAcceptanceModal';
import { bodyOf } from '@/lib/terms/legal-text';
import { legalDocument, type LegalDocument } from '@/lib/terms/legal-documents';

/** `/legal/:doc`: a legal document, public (no sign-in, no agent, no workspace). */
export default function Legal(): JSX.Element {
  const { doc: id } = useParams<{ doc: string }>();
  const navigate: NavigateFunction = useNavigate();
  const doc: LegalDocument | undefined = legalDocument(id);
  return (
    <SignedOutPage logoIsLink aside={<HomeLink>Back to sign in</HomeLink>}>
      <main className="legal-print mx-auto w-full max-w-3xl pb-12 pt-8">
        <LegalLinks current={doc?.id} className="mb-8 print:hidden" />
        {doc === undefined ? (
          <div data-testid="legal-not-found">
            <h1 className="text-2xl font-semibold">That document does not exist</h1>
            <p className="mt-2 text-sm text-muted-foreground">Choose one of the documents above.</p>
          </div>
        ) : (
          <article data-testid="legal-document" aria-labelledby="legal-title">
            <h1 id="legal-title" className="text-3xl font-semibold tracking-tight">{doc.title}</h1>
            <p className="mb-8 mt-2 text-sm text-muted-foreground" data-testid="legal-facts">{documentFacts(doc)}</p>
            <LegalMarkdown text={bodyOf(doc.text)} onOpenDocument={(path: string): void => { void navigate(path); }} />
          </article>
        )}
      </main>
    </SignedOutPage>
  );
}
