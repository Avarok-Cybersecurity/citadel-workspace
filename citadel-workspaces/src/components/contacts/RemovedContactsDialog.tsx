/**
 * Says which contacts this account lost and, where the server kept it, who removed each; each
 * one can be sent a new request from here.
 */
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { removalSentence, type RemovedContactNotice } from '@/lib/contacts-removed/read';
import { useRemovedContacts, type RemovedContacts } from './use-removed-contacts';

export function RemovedContactsDialog(): JSX.Element {
  const { removed, asked, askAgain, close }: RemovedContacts = useRemovedContacts();
  return (
    <AlertDialog open={removed.length > 0}>
      <AlertDialogContent data-testid="removed-contacts">
        <AlertDialogHeader>
          <AlertDialogTitle>{removed.length === 1 ? 'A contact was removed' : 'Contacts were removed'}</AlertDialogTitle>
          <AlertDialogDescription>
            You can no longer message {removed.length === 1 ? 'this contact' : 'these contacts'} until a new request is accepted.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex flex-col gap-3">
          {removed.map((contact: RemovedContactNotice): JSX.Element => (
            <li key={contact.peerCid.toString()} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm">{removalSentence(contact)}</span>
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
