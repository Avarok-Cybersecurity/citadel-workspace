/**
 * One page of the guide's slide show, by its id (guide-flow.ts): the question in plain words and
 * the choices that answer it. A page whose answer finishes the task does it through the actions
 * (guide-types.ts) and reports it done.
 */
import { lazy, Suspense, useState } from 'react';
import { CalendarDays, Clock, Layers, Moon, Sun, User, Users } from 'lucide-react';
import { CalendarPlus, FileUp, Globe2, SlidersHorizontal, Sunrise, Sunset } from '../calendar-icons';
import type { CivilDate } from '@/lib/calendar/generated/CivilDate';
import type { EventDraft } from '@/lib/calendar/event-draft';
import { addDraft, findDays, freeStarts, meetingDraft, parseClockAnswer, parseDate, PART_OF_DAY, weekFocus } from '@/lib/calendar/guide/guide-actions';
import type { GuideAnswer, Answers, PageId } from '@/lib/calendar/guide/guide-flow';
import { CUSTOM_LENGTH, LENGTHS, lengthWords } from '@/lib/calendar/guide/guide-length';
import { dateKey } from '@/lib/calendar/grid-keyboard';
import { Choices, ConfirmPage, FieldPage, PeoplePage, Question, type ChoiceItem } from './guide-parts';
import { FilePage, SourcesPage } from './guide-pages-more';
import type { GuideActions, GuideData } from './guide-types';
import { LoadingNote } from '../LoadingNote';

export interface GuidePageProps {
  readonly page: PageId;
  readonly answers: Answers;
  readonly data: GuideData;
  readonly actions: GuideActions;
  readonly onAnswer: (value: GuideAnswer) => void;
  /** The task is done: `said` tells the member what happened. */
  readonly onDone: (said: string) => void;
}

const item = (value: string, label: string, hint: string | null, icon: ChoiceItem['icon']): ChoiceItem => ({ value, label, hint, icon });
const str = (a: GuideAnswer | undefined): string => (typeof a === 'string' ? a : '');
const list = (a: GuideAnswer | undefined): readonly string[] => (Array.isArray(a) ? a : []);
/** The place as the guide names it: a page by its name, a chat as "this chat". */
const named = (d: GuideData): string => (d.placeIsChat ? 'this chat' : d.placeName);
const where = (d: GuideData): string => (d.placeIsChat ? 'in this chat' : `on ${d.placeName}`);

const CustomLengthDialog: React.LazyExoticComponent<typeof import('./CustomLengthDialog').default> = lazy(() => import('./CustomLengthDialog'));
const CUSTOM: string = 'custom';

/** The three usual lengths, and "Custom…", which asks for any other in a small window. */
function LengthChoices({ props }: { props: GuidePageProps }): JSX.Element {
  const [asking, setAsking] = useState<boolean>(false);
  // Mounted from the first ask on, so closing it is the dialog's own close and focus goes back.
  const [asked, setAsked] = useState<boolean>(false);
  const items: ChoiceItem[] = [...LENGTHS.map((m: number) => item(String(m), lengthWords(m), null, Clock)), item(CUSTOM, 'Custom…', 'Set the hours and minutes', SlidersHorizontal)];
  return (
    <>
      <Choices items={items} chosen={null} onChoose={(v: string): void => { if (v === CUSTOM) { setAsked(true); setAsking(true); } else props.onAnswer(v); }} />
      {asked && (
        <Suspense fallback={asking ? <LoadingNote text="Opening…" at="center" /> : null}>
          <CustomLengthDialog open={asking} initial={CUSTOM_LENGTH.start} onClose={(): void => setAsking(false)} onChoose={(m: number): void => { setAsking(false); props.onAnswer(String(m)); }} />
        </Suspense>
      )}
    </>
  );
}

function FreeTimes({ props }: { props: GuidePageProps }): JSX.Element {
  const { data, answers } = props;
  const length: number = Number(str(answers['find.length']));
  const days: CivilDate[] = findDays(str(answers['find.days']), data.today, data.week, data.math);
  const offers: ChoiceItem[] = days.flatMap((day: CivilDate) => {
    const earliest: number = dateKey(day) === dateKey(data.today) ? data.nowMinute : 0;
    return freeStarts(data.chipsOn(day), length, earliest).map((s: number) => item(`${dateKey(day)} ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`, data.dayWords(day), data.clockWords(s), CalendarDays));
  }).slice(0, 8);
  if (offers.length === 0) return <p className="text-base text-muted-foreground" data-testid="calendar-guide-no-free-time">Nothing is free then. Go back and try another week.</p>;
  return <Choices items={offers} chosen={null} onChoose={props.onAnswer} />;
}

function Body({ props }: { props: GuidePageProps }): JSX.Element {
  const { page, answers, data, actions, onAnswer, onDone } = props;
  switch (page) {
    case 'add.title': return <FieldPage label="What is it called?" type="text" initial={str(answers['add.title'])} placeholder="For example: Lunch with Sam" onNext={onAnswer} />;
    case 'add.day': return <Choices items={[item('today', 'Today', data.dayWords(data.today), Sun), item('tomorrow', 'Tomorrow', data.dayWords(data.math.addDays(data.today, 1)), Sunrise), item('pick', 'Another day', 'Choose it on the next page', CalendarDays)]} chosen={null} onChoose={onAnswer} />;
    case 'add.date': return <FieldPage label="Which day?" type="date" initial={dateKey(data.today)} placeholder={null} onNext={onAnswer} />;
    case 'add.time': return <Choices items={[item('morning', 'Morning', data.clockWords(PART_OF_DAY.morning), Sunrise), item('afternoon', 'Afternoon', data.clockWords(PART_OF_DAY.afternoon), Sun), item('evening', 'Evening', data.clockWords(PART_OF_DAY.evening), Sunset), item('all_day', 'All day', 'No set time', Moon), item('pick', 'A different time', 'Choose it on the next page', Clock)]} chosen={null} onChoose={onAnswer} />;
    case 'add.clock': return <FieldPage label="What time?" type="time" initial="10:00" placeholder={null} onNext={onAnswer} />;
    case 'add.length': case 'find.length': return <LengthChoices props={props} />;
    case 'add.who': return <Choices items={[item('everyone', `Everyone ${where(data)}`, 'They will see it on this calendar', Users), item('me', 'Just me', 'Nobody else sees it', User)]} chosen={null} onChoose={onAnswer} />;
    case 'add.confirm': {
      const draft: EventDraft = addDraft(answers, data.today, data.math, data.shared);
      const when: string = draft.allDay ? `${data.dayWords(draft.date)}, all day` : `${data.dayWords(draft.date)} at ${data.clockWords(parseClockAnswer(draft.start))}`;
      return <ConfirmPage summary={`“${draft.title}”, ${when}${draft.visibility === 'private' ? ', just for you' : `, for everyone ${where(data)}`}.`} action="Add it"
        onConfirm={async (): Promise<string | null> => { const why: string | null = await actions.addEvent(draft, []); if (why === null) onDone(`Added “${draft.title}” to ${data.dayWords(draft.date)}.`); return why; }} />;
    }
    case 'find.people': return <PeoplePage people={data.people} initial={list(answers['find.people'])} onNext={onAnswer} />;
    case 'find.days': return <Choices items={[item('this', 'This week', 'From today', CalendarDays), item('next', 'Next week', null, CalendarDays)]} chosen={null} onChoose={onAnswer} />;
    case 'find.slot': return <FreeTimes props={props} />;
    case 'find.confirm': {
      const [day, clock] = str(answers['find.slot']).split(' ');
      const people: readonly string[] = list(answers['find.people']);
      const draft: EventDraft = meetingDraft(people, parseDate(day ?? ''), parseClockAnswer(clock ?? ''), Number(str(answers['find.length'])));
      return <ConfirmPage summary={`A meeting with ${people.join(', ')} on ${data.dayWords(draft.date)} at ${data.clockWords(parseClockAnswer(draft.start))}, for ${lengthWords(Number(str(answers['find.length']))).toLowerCase()}.`} action="Add it to the calendar"
        onConfirm={async (): Promise<string | null> => { const why: string | null = await actions.addEvent(draft, people); if (why === null) onDone(`Added your meeting with ${people.join(', ')}.`); return why; }} />;
    }
    case 'week.which': return <Choices items={[item('this', 'This week', null, CalendarDays), item('next', 'Next week', null, CalendarPlus)]} chosen={null} onChoose={(v: string): void => { actions.showWeek(weekFocus(v, data.today, data.math)); onDone(v === 'next' ? 'Here is next week.' : 'Here is your week.'); }} />;
    case 'import.where': return <Choices items={[item('file', 'In a file on this device', 'A file ending in .ics', FileUp), item('app', 'In another calendar app', 'Like Google or Apple Calendar', Globe2)]} chosen={null} onChoose={onAnswer} />;
    case 'import.app': return <Choices items={[item('ready', 'I have saved the file', 'In the other app, choose Export or Share and save it as a file. Then come back here.', FileUp)]} chosen={null} onChoose={onAnswer} />;
    case 'import.file': return <FilePage onFile={(file): void => { actions.openFile(file); onDone(`Opened ${file.name}. Check the events, then press Import.`); }} />;
    case 'which.mode': return <Choices items={[item('context', `Just ${named(data)}`, 'Only what is on this calendar', CalendarDays), item('everything', 'Everything I can see', 'All your calendars together, each in its own colour', Layers), item('some', 'Let me choose', 'Pick the calendars to show', Users)]} chosen={null}
      onChoose={(v: string): void => { if (v === 'some') { onAnswer(v); return; } actions.showSources(v === 'context' ? 'context' : 'everything', null); onDone(v === 'context' ? `Showing ${named(data)}.` : 'Showing everything you can see.'); }} />;
    case 'which.sources': return <SourcesPage sources={data.sources} onShow={(on: string[]): void => { actions.showSources('everything', on); onDone(`Showing ${on.length === 1 ? '1 calendar' : `${on.length} calendars`}.`); }} />;
  }
}

const QUESTIONS: Readonly<Record<PageId, string>> = {
  'add.title': 'What is it called?', 'add.day': 'Which day?', 'add.date': 'Pick the day', 'add.time': 'What time?', 'add.clock': 'Pick the time',
  'add.length': 'How long will it take?', 'add.who': 'Who should see it?', 'add.confirm': 'Does this look right?',
  'find.people': 'Who do you want to meet?', 'find.length': 'How long will it take?', 'find.days': 'When?', 'find.slot': 'Pick a time that is free', 'find.confirm': 'Does this look right?',
  'week.which': 'Which week?', 'import.where': 'Where are the events now?', 'import.app': 'First, save them as a file', 'import.file': 'Choose the file',
  'which.mode': 'What would you like to see?', 'which.sources': 'Which calendars?',
};

export function GuidePage(props: GuidePageProps): JSX.Element {
  return (
    <div className="flex flex-col gap-[14px]" data-testid={`calendar-guide-page-${props.page}`}>
      <Question>{QUESTIONS[props.page]}</Question>
      <Body props={props} />
    </div>
  );
}
