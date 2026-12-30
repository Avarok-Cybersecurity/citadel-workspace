/** A task's name, changed: one field, Enter or "Rename" keeps it, Escape leaves it. The rule for what a name may be is the window manager's (window-tasks.ts). */
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { MAX_TASK_NAME } from '@/lib/desktop/window-tasks';
import type { DeskAction, DeskTask } from '@/lib/desktop/window-types';

export function TaskRename({ task, onDone, dispatch }: { task: DeskTask; onDone: () => void; dispatch: (action: DeskAction) => void }): JSX.Element {
  const [name, setName] = useState<string>(task.name);
  const keep = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (name.trim() === '') return;
    dispatch({ kind: 'name-task', task: task.id, name });
    onDone();
  };
  return (
    <Dialog open onOpenChange={(open: boolean): void => { if (!open) onDone(); }}>
      <DialogContent className="max-w-[420px]" data-testid="desk-task-rename">
        <form onSubmit={keep} className="flex flex-col gap-[14px]">
          <DialogHeader>
            <DialogTitle>Rename the task</DialogTitle>
            <DialogDescription>Its windows stand together in the taskbar under this name. Only you see it.</DialogDescription>
          </DialogHeader>
          <Input aria-label="The task’s name" value={name} maxLength={MAX_TASK_NAME} onChange={(event): void => setName(event.target.value)} className="h-[44px]" data-testid="desk-task-name" />
          <DialogFooter><Button type="submit" className="h-[44px]" disabled={name.trim() === ''}>Rename</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
