/**
 * Says which contacts this account lost and, where the server kept it, who removed each; each
 * one can be sent a new request from here.
 */
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { removalSentence, type RemovedContactNotice } from '@/lib/contacts-removed/read';
import { useRemovedContacts, type RemovedContacts } from './use-removed-contacts';

export interface RemovedContactsViewProps {
  readonly removed: readonly RemovedContactNotice[];
  readonly asked: ReadonlySet<bigint>;
  readonly askAgain: (peerCid: bigint) => void;
  readonly close: () => void;
}

/** The dialog itself, over whatever list it is given (the harness renders it with fixed rows). */
export function RemovedContactsView({ removed, asked, askAgain, close }: RemovedContactsViewProps): JSX.Element {
  return (
    <AlertDialog open={removed.length > 0}>
      <AlertDialogContent data-testid="removed-contacts" className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col">
        <AlertDialogHeader>
          <AlertDialogTitle>{removed.length === 1 ? 'A contact was removed' : 'Contacts were removed'}</AlertDialogTitle>
          <AlertDialogDescription>
            You can no longer message {removed.length === 1 ? 'this contact' : 'these contacts'} until a new request is accepted.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul data-testid="removed-contacts-list" className="-m-1 flex min-h-0 flex-col gap-3 overflow-y-auto p-1">
          {removed.map((contact: RemovedContactNotice): JSX.Element => (
            <li key={contact.peerCid.toString()} data-testid="removed-contact" className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{removalSentence(contact)}</span>
              <Button
                variant="outline"
                className="h-[44px] shrink-0"
                disabled={asked.has(contact.peerCid)}
                onClick={(): void => askAgain(contact.peerCid)}
              >
                {asked.has(contact.peerCid) ? 'Request sent' : 'Send request again'}
              </Button>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <Button className="h-[44px]" onClick={close}>OK</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function RemovedContactsDialog(): JSX.Element {
  const state: RemovedContacts = useRemovedContacts();
  return <RemovedContactsView {...state} />;
}
