/**
 * What reaches a running app from outside it, by the ports it is bound to: a topic's and a session's
 * arrivals, who comes into its window and leaves it, and what the person does in the conversation or the field of text it shows. All of it
 * only while the app runs and is not closing.
 */
import type { ZoneHost } from '@/components/office/app-zone/app-zone-environment';
import type { AppInstance } from '../host/instance';
import type { SessionArrival, TopicArrival } from '../host/ports';
import type { AppEvent } from '../sdk/generated/AppEvent';
import type { ConversationEvent } from '../sdk/generated/ConversationEvent';
import type { PeopleHere } from '../sdk/generated/PeopleHere';
import type { TextEvent } from '../sdk/generated/TextEvent';
import type { TextDrafts } from '../text/text-drafts';
import type { BoundPorts } from './host-ports';

/** Returns the stop of what is listened to; the conversation and the text end with their own `end`. */
export function feedApp(app: AppInstance, open: () => boolean, ports: BoundPorts['ports'], slots: Pick<ZoneHost, 'conversation' | 'text'>, drafts: TextDrafts | null, report: (what: string, detail: unknown) => void): () => void {
  const post = (event: AppEvent): void => { if (open() && app.state === 'running') app.postEvent(event); };
  const stops: ((() => void) | undefined)[] = [
    ports.topic?.onEvent((a: TopicArrival): void => post({ topic: { name: a.name, event: a.event } })),
    ports.session?.onEvent((a: SessionArrival): void => post({ session: { session: a.session, event: a.event } })),
    ports.people?.onChange((now: PeopleHere): void => post({ people: now }), (error: unknown): void => report('[apps] an app was not told who is in its window', error)),
  ];
  slots.conversation.connect((event: ConversationEvent): void => post({ conversation: event }));
  slots.text.connect((event: TextEvent): void => post({ text: event }), drafts);
  return (): void => { for (const stop of stops) stop?.(); };
}
