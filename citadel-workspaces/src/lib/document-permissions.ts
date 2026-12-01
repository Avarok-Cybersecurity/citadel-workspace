/**
 * What the workspace server requires to write a page's document: the kernel's
 * `documents::required_permission` for Append and StoreSnapshot. A gate that offers editing asks
 * for exactly this, or it offers edits the server refuses. Held to the Rust by
 * components/documents/__tests__/the-edit-gate-asks-what-the-server-enforces.test.tsx, which reads
 * the server's rule from citadel-workspace-types/bindings/document-permissions.json.
 */
import type { Permission } from 'citadel-workspace-client-ts';

export const PAGE_DOCUMENT_WRITE: Permission = 'EditMdx';
