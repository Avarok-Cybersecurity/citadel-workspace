import { lazy, Suspense, type LazyExoticComponent } from 'react';
import type { TaskDesk } from './task-desk';
import type { TaskManagerProps } from './TaskManager';

/** Fetched when it is first opened: many never do. */
const TaskManager: LazyExoticComponent<(props: TaskManagerProps) => JSX.Element> = lazy(async () => {
  const [view, ports] = await Promise.all([import('./TaskManager'), import('./task-ports-page')]);
  return { default: (props: TaskManagerProps): JSX.Element => <view.TaskManager ports={ports.PAGE_TASK_PORTS} {...props} /> };
});

/** The Task Manager in a desktop window. */
export function TaskWindow({ desk }: { desk: TaskDesk }): JSX.Element {
  return <Suspense fallback={<p role="status" className="p-[16px] text-[14px] text-muted-foreground">Loading…</p>}><TaskManager desk={desk} /></Suspense>;
}
