/**
 * An account shared between windows, as the window without it sees it: the notice over the
 * workspace it lost, the form that joins one open elsewhere, and a sign-in the server refuses
 * for the device. Real components; the agent's answers are input.
 */
import { MemoryRouter } from 'react-router-dom';
import { DetachedNotice } from '@/components/ui/DetachedNotice';
import { OpenHereToo } from '@/components/OpenHereToo';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { Login } from '@/components/Login';
import { websocketService } from '@/lib/websocket-service';
import { eventEmitter } from '@/lib/event-emitter';

const NAME = 'margaret.hamilton.apollo';
const BENCH = 'bench.work.avarok.net';

/** The workspace under the notice, with a field someone was typing in. `elsewhere`: another window has the session. */
function Detached({ elsewhere = true }) {
  return (
    <>
      <main style={{ padding: 16 }}><input data-testid="under-the-notice" defaultValue="half a message" aria-label="Message" /></main>
      <DetachedNotice username={NAME} elsewhere={elsewhere} reopen={async () => false} leave={() => {}}
        join={async () => { throw new Error("The server did not accept that sign-in. Check the password; after several wrong tries, wait a minute before the next"); }} />
    </>
  );
}

const HereToo = () => <MemoryRouter><ConfirmDialogProvider><OpenHereToo username={NAME} onClose={() => {}} onMoveInstead={() => {}} /></ConfirmDialogProvider></MemoryRouter>;

/** The agent knows the account and its server; the server refuses this device's copy of it. */
function RefusedDevice() {
  websocketService.sendMessage = async (request) => {
    const asked = /** @type {{ request_id?: string } | undefined} */ (request.GetAccountInformation);
    const id = asked?.request_id;
    if (!id) return;
    const accounts = { 3: { username: NAME, full_name: 'Margaret Hamilton', peers: {}, server_host: BENCH } };
    setTimeout(() => eventEmitter.emit('websocket-message', { GetAccountInformationResponse: { request_id: id, accounts } }), 0);
  };
  websocketService.connect = async (requestId) => {
    setTimeout(() => eventEmitter.emit('websocket-message', { ConnectFailure: { request_id: requestId, cid: 0n, message: 'The server refused this connect' } }), 0);
  };
  return <MemoryRouter><Login initialUsername={NAME} onNext={() => {}} onCancel={() => {}} /></MemoryRouter>;
}

export const DETACHED_SCENARIOS = { detached: () => <Detached />, 'detached-unheld': () => <Detached elsewhere={false} />, 'open-here-too': HereToo, 'sign-in-refused-device': RefusedDevice };
