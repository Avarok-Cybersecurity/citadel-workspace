import { getEntityMetadata, type EntityTypeMetadata } from '@/lib/entity-type-registry';
import type { AdminEntityType } from './types';

/** The schema's words for the level an admin panel is open on; the panel itself says 'workspace' for the root. */
export function adminLevel(entityType: AdminEntityType): EntityTypeMetadata {
  return getEntityMetadata(entityType === 'workspace' ? 'Workspace' : entityType);
}
