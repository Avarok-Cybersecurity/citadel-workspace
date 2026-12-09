/**
 * File Transfer Integration Test: files sent in chat arrive whole.
 *
 * 1. Create two users in separate browser contexts
 * 2. P2P register Alice -> Bob, Bob accepts
 * 3. Open the conversation on both sides
 * 4. Alice sends a file the way a person does: the chat's send dialog, choosing the file
 * 5. Bob is offered it, accepts, and the bubble reaches `complete`
 * 6. Alice sends three more; Bob accepts each
 * 7. Bob's FILES list shows all four, newest first
 * 8. Bob downloads each from its bubble's menu, and the bytes equal what Alice sent
 *
 * The verdict is judgeFileTransfers (lib/transfer-verdict.ts): a refused send, a file never
 * offered or never completed, bytes that differ, or a FILES list that is not exactly the four
 * files each fail the spec.
 *
 * What this replaced passed while checking nothing. It sent a path inside the agent's
 * container, which the agent refuses ("SendFile source must be a file chosen through this
 * session's file picker"), and printed the refusal as "REAL PROTOCOL WORKS: PASS"; it read the
 * received bytes through `getReceivedFileAsText`, which does not exist; and it counted neither
 * that nor the FILES list toward its verdict. The FILES list it saw lacked `test-transfer.txt`
 * because that was the refused send: no offer for it ever reached Bob.
 *
 * Choosing the file: the Docker agent is headless and says `native_picker: false`, so the
 * browser's own chooser is the picker (lib/native-picker.ts; test:native-file-picker covers
 * the native button). Either way the bytes come from a file the person chose in this session.
 */

import { Page } from 'playwright';
import {
  sleep,
  createBrowser,
  createAccount,
  p2pRegister,
  acceptP2PRequest,
  openConversation,
  takeScreenshot,
  setupConsoleCapture,
  TestHarness,
  runTestMain,
} from '../lib/index.js';
import { receiveAndVerify, sendThroughBrowser } from '../lib/native-picker.js';
import { downloadReceived, openSendDialog, sidebarFileNames, watchSendRefusals, type SendRefusals } from '../lib/transfer-io.js';
import { judgeFileTransfers, type FileOutcome, type SendAnswer, type TransferVerdict } from '../lib/transfer-verdict.js';

const timestamp: number = Date.now();
const USER1: string = `file_alice_${timestamp}`;
const USER2: string = `file_bob_${timestamp}`;

/** In send order. The first is sent and received alone; the other three are offered together. */
const FILES: readonly { readonly name: string; readonly content: string }[] = [
  { name: 'test-transfer.txt', content: `Hello from Citadel! This is a P2P file transfer test - timestamp: ${timestamp}` },
  { name: 'transfer-1.txt', content: `File 1 content - ${timestamp}` },
  { name: 'transfer-2.txt', content: `File 2 content - ${timestamp + 1}` },
  { name: 'transfer-3.txt', content: `File 3 content - ${timestamp + 2}` },
];

/** A refusal comes back within milliseconds of the send; this is the window it is looked for in. */
const REFUSAL_WINDOW_MS: number = 2000;
const COMPLETE_WITHIN_MS: number = 60000;

/** Alice chooses `name` in the send dialog and sends it; the agent's answer is what it says. */
async function send(page: Page, refusals: SendRefusals, file: { name: string; content: string }): Promise<SendAnswer> {
  console.log(`\n=== ${USER1}: Sending ${file.name} ===`);
  const before: number = refusals.all().length;
  if (!(await openSendDialog(page))) return { taken: false, reason: 'the send dialog did not open' };
  const closed: boolean = await sendThroughBrowser(page, file.name, file.content);
  await sleep(REFUSAL_WINDOW_MS);
  const refused: readonly string[] = refusals.all().slice(before);
  if (refused.length > 0) return { taken: false, reason: refused.join(' | ') };
  if (!closed) return { taken: false, reason: 'the send dialog did not close' };
  console.log(`  Sent: ${file.name}`);
  return { taken: true };
}

async function runTest(): Promise<boolean> {
  const harness: TestHarness = await TestHarness.create({
    restartBackend: true,
    testName: 'File Transfer Integration Test',
    reportFileName: 'FILE_TRANSFER_TEST_REPORT.json',
    metadata: { user1: USER1, user2: USER2 },
  });
  const uxTracker = harness.uxTracker;
  console.log(`User 1 (Alice): ${USER1}`);
  console.log(`User 2 (Bob): ${USER2}`);

  // Separate contexts, so each user has their own storage.
  const { browser, context } = await createBrowser();
  const context2 = await browser.newContext();

  const setup = { aliceCreated: false, bobCreated: false, registered: false, aliceChat: false, bobChat: false };
  const answers: SendAnswer[] = [];
  const received: { offered: boolean; transferred: boolean }[] = [];
  const downloads: (Uint8Array | null)[] = [];
  let sidebar: string[] = [];

  try {
    const page1: Page = await context.newPage();
    const page2: Page = await context2.newPage();
    // Before the first load, or the agent socket is opened unseen.
    const refusals: SendRefusals = watchSendRefusals(page1);

    setupConsoleCapture(page1, 'Alice', ['P2P', 'file', 'transfer', 'error', 'FileTransferBubble', 'SendFile', 'ILM']);
    setupConsoleCapture(page2, 'Bob', ['P2P', 'file', 'transfer', 'error', 'FileTransferBubble', 'SendFile', 'ILM']);

    console.log('\nSTEP 1: Account Creation');
    setup.aliceCreated = await createAccount(page1, USER1, { isFirstUser: true, uxTracker });
    setup.bobCreated = await createAccount(page2, USER2, { isFirstUser: false, uxTracker });
    await sleep(10000);

    console.log('\nSTEP 2: P2P Registration');
    setup.registered = await p2pRegister(page1, USER1, USER2, uxTracker);
    await sleep(3000);
    await acceptP2PRequest(page2, USER2, uxTracker, USER1);
    await sleep(5000);

    console.log('\nSTEP 3: Open Conversations');
    setup.aliceChat = await openConversation(page1, USER1, USER2, uxTracker);
    await sleep(3000);
    setup.bobChat = await openConversation(page2, USER2, USER1, uxTracker);
    await sleep(3000);

    console.log('\nSTEP 4-5: One file, sent and received');
    answers.push(await send(page1, refusals, FILES[0]));
    received.push(answers[0].taken ? await receiveAndVerify(page2, FILES[0].name, COMPLETE_WITHIN_MS) : { offered: false, transferred: false });
    await takeScreenshot(page2, 'TRANSFER_RECEIVED_bob');

    console.log('\nSTEP 6: Three more, offered together');
    for (const file of FILES.slice(1)) answers.push(await send(page1, refusals, file));
    for (const [i, file] of FILES.entries()) {
      if (i === 0) continue;
      received.push(answers[i].taken ? await receiveAndVerify(page2, file.name, COMPLETE_WITHIN_MS) : { offered: false, transferred: false });
    }
    await takeScreenshot(page2, 'MULTI_TRANSFER_RECEIVED_bob');

    console.log('\nSTEP 7: Bob\'s FILES list');
    sidebar = await sidebarFileNames(page2, FILES.length, 15000);
    console.log(`  FILES list (top to bottom): ${sidebar.join(', ') || '(empty)'}`);
    await takeScreenshot(page2, 'SIDEBAR_FILES_bob');

    console.log('\nSTEP 8: Bob downloads each file');
    for (const [i, file] of FILES.entries()) {
      downloads.push(received[i].transferred ? await downloadReceived(page2, file.name, 30000) : null);
      console.log(`  ${file.name}: ${downloads[i] === null ? 'no download' : `${downloads[i]!.length} bytes`}`);
    }
    await takeScreenshot(page1, 'FINAL_alice');
    await takeScreenshot(page2, 'FINAL_bob');

    const outcomes: FileOutcome[] = FILES.map((file, i: number): FileOutcome => ({
      name: file.name,
      sentBytes: new TextEncoder().encode(file.content),
      send: answers[i],
      offered: received[i].offered,
      completed: received[i].transferred,
      receivedBytes: downloads[i],
    }));
    const verdict: TransferVerdict = judgeFileTransfers(outcomes, sidebar);
    const setupPassed: boolean = Object.values(setup).every(Boolean);

    console.log('\n' + '='.repeat(60));
    console.log('TEST RESULTS');
    console.log('='.repeat(60));
    for (const [step, ok] of Object.entries(setup)) console.log(`  ${step.padEnd(14)} ${ok ? 'PASS' : 'FAIL'}`);
    for (const o of outcomes) {
      const bytesState: string = o.receivedBytes === null ? 'not downloaded' : `${o.receivedBytes.length}/${o.sentBytes.length} bytes`;
      console.log(`  ${o.name.padEnd(18)} sent=${o.send.taken} offered=${o.offered} complete=${o.completed} ${bytesState}`);
    }
    for (const failure of verdict.failures) console.log(`  FAIL: ${failure}`);

    const passed: boolean = setupPassed && verdict.passed;
    harness.finalize(passed, { setup, outcomes: outcomes.map(({ sentBytes: _s, receivedBytes: _r, ...rest }) => rest), sidebar, failures: verdict.failures });
    return passed;
  } catch (error) {
    console.error('\nTest error:', error);
    throw error;
  } finally {
    await browser.close();
  }
}

runTestMain(runTest);
