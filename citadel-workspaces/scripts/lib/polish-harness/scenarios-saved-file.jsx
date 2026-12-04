/**
 * A file the agent saved, in its dialog: the real dialog, offer and actions, over an agent that
 * answers as the agent does (ReceivedFileAction's answers) and records what it was asked in
 * window.savedFileAsked, because the agent is I/O behind a WebSocket.
 *
 *   saved-file-open      a .pdf no Citadel App opens: Open, on a computer
 *   saved-file-reveal    a .dmg the agent will not open: Reveal in folder
 *   saved-file-app       a .docx Citadel Docs opens: the dialog as it was, no Open
 *   saved-file-refused   a .pdf deleted after it arrived: the refusal, as a sentence
 *   saved-file-phone     a .pdf on a phone (no agent here): Open hands it to the browser
 */
import { FilePreviewDialog } from '@/components/layout/sidebar/FilePreviewDialog';

const NOOP = () => {};
window.savedFileAsked = [];

function details(name) {
  const savedPath = `/Users/alice/Library/Application Support/Citadel/transfers/9/${name}`;
  return { id: `t-${name}`, name, type: 'Unknown', size: 482_133, sender: { name: 'Bob' }, provenance: 'Sent by Bob', createdAt: 'Today, 09:41', savedTo: savedPath, agentKey: { cid: 7n, peerCid: 9n, savedPath } };
}

function agent(answers, agentHere) {
  return {
    action: async (key, action) => {
      window.savedFileAsked.push(`${action} ${key.savedPath.split('/').pop()}`);
      return answers[action] ?? { kind: 'done', openable: true };
    },
    handoff: { readChunk: async () => ({ totalSize: 3n, offset: 0n, data: new Uint8Array([37, 80, 68]) }), canShare: () => false, share: async () => undefined, save: NOOP },
    agentHere,
  };
}

const dialog = (name, io) => () => <FilePreviewDialog file={details(name)} isOpen onClose={NOOP} failure={null} io={io} />;

export const SAVED_FILE_SCENARIOS = {
  'saved-file-open': dialog('Site-survey-north-depot.pdf', agent({}, true)),
  'saved-file-reveal': dialog('Installer.dmg', agent({ Inspect: { kind: 'done', openable: false } }, true)),
  'saved-file-app': dialog('Quarterly-plan.docx', agent({}, true)),
  'saved-file-refused': dialog('Site-survey-north-depot.pdf', agent({ Inspect: { kind: 'refused', refusal: 'Gone', message: 'gone' } }, true)),
  'saved-file-phone': dialog('Site-survey-north-depot.pdf', agent({}, false)),
};
