/**
 * Home's two pages as someone who may edit and publish sees them, in the real shell: the page
 * members read under the switch (?page= unset), and the shipped PublishedPage over its port's
 * contract fake (src/test/publishing-fake.ts).
 *
 *   publishing            published twice, the draft newer than what is up
 *   publishing-new        nobody has written it yet
 *   publishing-off        this server has no address for published pages
 *   publishing-differs    what is up is not what was last published
 *   publishing-editor     may edit, not publish
 *   publishing-reader     may publish, not edit
 *   publishing-refused    publishing fails once: said, with Try again
 *   publishing-changed    someone else saved the draft meanwhile: saving is refused
 *   publishing-long       a title and an address as long as either may be
 */
import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/layout/AppLayout';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { HomePageSwitch, PAGE_PARAM, PUBLISHED } from '@/components/publishing/HomePageSwitch';
import { PublishedPage } from '@/components/publishing/PublishedPage';
import { content, fakePublishing, PLACE } from '@/test/publishing-fake';
import { SETTINGS_PEOPLE, SettingsWorld } from './scenarios-settings.jsx';

const NAME = 'Tidewater Labs';
const NOTHING = () => {};
const ROSTER = { members: SETTINGS_PEOPLE, isLoadingMembers: false, membersUnavailable: false, membersHidden: false, reloadMembers: NOTHING };
const nameOf = (username) => SETTINGS_PEOPLE.find((p) => p.username === username)?.displayName ?? username;
const page = (words) => `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <title>${NAME}</title>\n</head>\n<body>\n  <h1>${NAME}</h1>\n  <p>${words}</p>\n</body>\n</html>\n`;
const LONG = 'A'.repeat(80);
const LONG_PLACE = { At: { page: `https://${'a'.repeat(63)}.work.avarok.net/`, direct: `https://${'a'.repeat(63)}.published.example/` } };

/** A port whose workspace has already published `titles`, in turn, then saved a newer draft. */
function published(titles, place) {
  const fake = fakePublishing(place, 'mara');
  for (const [i, title] of titles.entries()) {
    fake.saveElsewhere(content(page(`Version ${i + 1}`), title), 'jonas');
    // Settles at once: the fake changes its state before its promise resolves.
    void fake.publish(fake.state.draft?.hash ?? '');
  }
  fake.saveElsewhere(content(page('Tide and current forecasting for small harbours.'), titles.at(-1)), 'priya');
  return fake;
}
const TWO = ['Tidewater Labs', 'Tidewater Labs: tide forecasts for small harbours'];
const PORTS = {
  usual: () => published(TWO, PLACE),
  fresh: () => fakePublishing(PLACE, 'mara'),
  off: () => fakePublishing('NotSetUp', 'mara'),
  differs: () => { const fake = published(TWO, PLACE); fake.state = { ...fake.state, health: 'Differs' }; return fake; },
  refused: () => { const fake = published(TWO, PLACE); const { publish } = fake; let first = true;
    fake.publish = (hash) => { if (first) { first = false; fake.refuseNext = { refusal: 'Unavailable', reason: 'The server that shows pages did not finish this. Try again' }; } return publish(hash); };
    return fake; },
  changed: () => { const fake = published(TWO, PLACE); const { saveDraft } = fake;
    fake.saveDraft = (words, replaces) => { fake.saveElsewhere(content(page('Written by Jonas meanwhile.')), 'jonas'); return saveDraft(words, replaces); };
    return fake; },
  long: () => published([LONG, LONG], LONG_PLACE),
};

function Pages({ port, canEdit, canPublish }) {
  const [params] = useSearchParams();
  const api = useMemo(() => PORTS[port](), [port]);
  const showing = params.get(PAGE_PARAM) === PUBLISHED ? 'published' : 'internal';
  return (
    <OfficeLayout title={NAME} nodeId={null} roster={ROSTER} isEditing={false} onEditToggle={NOTHING} canEdit={false}>
      <div className="h-full overflow-y-auto">
        <HomePageSwitch showing={showing} />
        {showing === 'published'
          ? <PublishedPage api={api} workspaceName={NAME} canEdit={canEdit} canPublish={canPublish} nameOf={nameOf} />
          : <p className="page-column py-[24px]" data-testid="internal-page">The page members read.</p>}
      </div>
    </OfficeLayout>
  );
}

const at = (port, { canEdit = true, canPublish = true } = {}) => () => (
  <SettingsWorld as="owner" route={`/?${PAGE_PARAM}=${PUBLISHED}`}><AppLayout><Pages port={port} canEdit={canEdit} canPublish={canPublish} /></AppLayout></SettingsWorld>
);

export const PUBLISHING_SCENARIOS = {
  publishing: at('usual'),
  'publishing-new': at('fresh'),
  'publishing-off': at('off'),
  'publishing-differs': at('differs'),
  'publishing-editor': at('usual', { canPublish: false }),
  'publishing-reader': at('usual', { canEdit: false }),
  'publishing-refused': at('refused'),
  'publishing-changed': at('changed'),
  'publishing-long': at('long'),
};
