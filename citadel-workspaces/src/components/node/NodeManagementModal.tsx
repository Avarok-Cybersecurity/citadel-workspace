import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { toastSuccess } from '@/lib/toast-helpers';
import WorkspaceService from '@/lib/workspace-service';
import { getEntityMetadata, type EntityTypeMetadata } from '@/lib/entity-type-registry';
import { midSentence } from '@/lib/level-text';
import type { DomainNode } from '@/components/layout/sidebar/TreeNodesSection';
import {
  EntityManagementModal,
  type FieldConfig,
  type ModeConfig,
} from '@/components/shared/EntityManagementModal';

interface NodeManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'create' | 'edit';
  /** Entity type name for creation (e.g., "Office", "Room", "Department"). */
  entityType: string;
  /** Parent node ID — required for create mode. */
  parentId?: string;
  /** Existing node data — required for edit mode. */
  node?: DomainNode;
  /** Create mode: the server accepted the new node under `parentId`. */
  onCreated?: (parentId: string) => void;
  /** Create mode: offer "New document" under the same parent instead; see NewDocumentDialog. */
  onNewDocument?: () => void;
}

/** `noun`: the level's name inside a sentence. */
function buildModes(noun: string): Record<'create' | 'edit', ModeConfig> {
  return {
    create: {
      title: `New ${noun}`,
      description: 'A place for a team, project or topic, with its own page, chat, calendar and members.',
      submitLabel: `Create ${noun}`,
      submittingLabel: 'Creating...',
    },
    edit: {
      title: `Edit ${noun}`,
      description: `Change this ${noun}’s name or description.`,
      submitLabel: `Update ${noun}`,
      submittingLabel: 'Updating...',
    },
  };
}

function buildFields(meta: ReturnType<typeof getEntityMetadata>): FieldConfig[] {
  return [
    {
      id: 'name',
      label: `${meta.label} name`,
      type: 'input',
      placeholder: meta.namePlaceholder,
      required: true,
    },
    {
      id: 'description',
      label: 'Description',
      type: 'textarea',
      placeholder: meta.descriptionPlaceholder,
    },
  ];
}

export function NodeManagementModal({
  isOpen,
  onClose,
  mode,
  entityType,
  parentId,
  node,
  onCreated,
  onNewDocument,
}: NodeManagementModalProps): JSX.Element {
  const { toast } = useToast();
  const meta: EntityTypeMetadata = getEntityMetadata(entityType);
  const noun: string = midSentence(meta.label);
  const modes: Record<"create" | "edit", ModeConfig> = buildModes(noun);
  const fields: FieldConfig[] = buildFields(meta);

  const handleSubmit = async (formData: Record<string, string>): Promise<void> => {
    if (mode === 'create') {
      if (parentId === undefined) {
        throw new Error('parentId is required for create mode');
      }
      await WorkspaceService.createNode(
        parentId,
        { Child: entityType },
        formData.name,
        formData.description ?? '',
      );
      toastSuccess(toast, `${meta.label} created`, `${formData.name} has been created.`);
      onCreated?.(parentId);
    } else if (mode === 'edit' && node) {
      await WorkspaceService.updateNode(node.id, {
        name: formData.name,
        description: formData.description,
      });
      toastSuccess(toast, `${meta.label} updated`, `${formData.name} has been updated.`);
    }
  };

  const initialData: { name: string; description: string; } | undefined = node
    ? { name: node.name, description: node.description ?? '' }
    : undefined;

  return (
    <EntityManagementModal
      isOpen={isOpen}
      onClose={onClose}
      mode={mode}
      modes={modes}
      fields={fields}
      initialData={initialData}
      onSubmit={handleSubmit}
      customContent={mode === 'create' && onNewDocument ? (
        <Button type="button" variant="outline" className="min-h-[44px] justify-start gap-2" onClick={onNewDocument} data-testid="node-modal-new-document">
          <FileText className="h-4 w-4" aria-hidden="true" />
          New document instead
        </Button>
      ) : undefined}
      entityName={noun}
    />
  );
}
