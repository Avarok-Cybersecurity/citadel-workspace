/** The bar over an open folder: one compact row and a menu on a phone, every control in sight where there is room. */
import { useIsMobile } from '@/hooks/use-mobile';
import { FileManagerAddressBar } from './FileManagerAddressBar';
import { FileManagerPhoneBar, type FileManagerPhoneBarProps } from './FileManagerPhoneBar';

export function FolderBar({ filter, transfers, ...address }: FileManagerPhoneBarProps): JSX.Element {
  return useIsMobile() ? <FileManagerPhoneBar {...address} filter={filter} transfers={transfers} /> : <FileManagerAddressBar {...address} />;
}
