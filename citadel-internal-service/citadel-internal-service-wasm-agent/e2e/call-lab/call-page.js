// One end of a call, in an E2E page whose agent page.js already started: opens the media session
// as a window does, sends paced audio and video, and notes when each of the peer's frames came.
// The frames hold no sound or picture; the lab measures their arrival (call-lab/run-call.mjs).
import * as client from './client-pkg/citadel_internal_service_wasm_client.js';
import { INITIAL_CONGESTION, PictureRates, PictureRoutes, applyDrop, applyRate, applyReport, levelFor, onNewRoute, rungThatFits, videoPaused } from './picture-ladder.js';

/** What a 1:1 call sends: 20 ms Opus frames, and at best 30 pictures a second at 1.2 Mbit/s. */
const AUDIO = { track: 0, kind: 0, everyMs: 20, bytes: 160, ticks: 960, keyframeEvery: 1 };
const VIDEO = { track: 1, kind: 1, everyMs: 1_000 / 30, bytes: 5_000, ticks: 3_000, keyframeEvery: 60 };
const VIDEO_BITS = VIDEO.bytes * 8 * 1_000 / VIDEO.everyMs;
const KEYFRAME = 1;
/** The app's waits between asks while there is no session (citadel-workspaces open-session-retry.ts). */
const ASK_AGAIN_MS = 1_000;
const ASK_AGAIN_MAX_MS = 5_000;
/** One open's answer, as the app waits for it (websocket-call-transport.ts MEDIA_OPEN_TIMEOUT_MS). */
const OPEN_ANSWER_MS = 10_000;
/** How often the far side of a call says how it arrives; here what this end left out stands for it. */
const QUALITY_EVERY_MS = 5_000;
const FOREVER_MS = 2 ** 31 - 1;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** When each of the peer's frames came, and which of its frames it was. */
const heard = { audio: [], video: [] };
const heardNumber = { audio: [], video: [] };
/** Frames this end's agent left out because the link was full, by when it said so. */
const leftOut = { audio: [], video: [] };
const events = [];
const note = (what) => events.push({ at: Date.now(), what });
let call = null;
/** Ends the wait between two asks, as the app does (citadel-workspaces path-wait.ts). */
let pathFound = () => {};

/** Every message the agent sends from now on, seen as it arrives; page.js keeps the queue. */
function onEveryMessage(see) {
    const kinds = { includes: () => true };
    let live = false;
    window.e2e.waitFor(kinds, FOREVER_MS, (message) => {
        const [kind] = Object.keys(message);
        if (live) see(kind, message[kind]);
        return false;
    }).catch(() => {});
    live = true;
}

function see(kind, body) {
    if (kind === 'MediaFrameNotification') {
        const [track, of] = body.kind === AUDIO.kind ? ['audio', AUDIO] : ['video', VIDEO];
        heard[track].push(Date.now());
        return void heardNumber[track].push(body.timestamp / of.ticks);
    }
    if (kind === 'PeerPathChangedNotification' && body.path !== 'server_relay') pathFound();
    if (kind === 'PeerPathChangedNotification') {
        note(`path ${body.path}${body.upgrading ? ' (upgrading)' : ''}`);
        if (call === null || !call.routes.changed(call.peer, body.path, Date.now())) return;
        call.rates.forget(call.peer);
        return step(onNewRoute(call.congestion, call.rates, [], VIDEO_BITS, Date.now()));
    }
    if (kind === 'MediaFramesDroppedNotification') {
        leftOut[body.track === AUDIO.track ? 'audio' : 'video'].push(Date.now());
        step(applyDrop(call.congestion, Date.now()));
        return void (call.keyframeDue = true);
    }
    if (kind === 'MediaRateNotification') {
        call.rates.tell(call.peer, body.picture_bits_per_second, Date.now());
        return step(applyRate(call.congestion, rungThatFits(body.picture_bits_per_second, VIDEO_BITS), Date.now()));
    }
    // An answer to an open is `ask`'s; any other refusal says the agent no longer sends for this call.
    if (kind === 'MediaSessionFailed' && !call.asked.has(body.request_id)) return void reopen(body.message);
    if (kind === 'MediaSessionClosed') return void reopen('closed by the agent');
    if (['DisconnectNotification', 'ServerConnectionLost', 'ServerReconnected', 'SupervisorNotification'].includes(kind)) note(kind);
}

/** The picture becomes what the app would send: another size begins with a keyframe. */
function step(congestion) {
    const before = call.congestion.rung;
    call.congestion = congestion;
    if (congestion.rung === before) return;
    call.keyframeDue = true;
    if (videoPaused(congestion)) call.routes.pictureOff(Date.now());
    note(videoPaused(congestion) ? 'no picture' : `a picture of ${levelFor(congestion).height} lines`);
}

/** What the app makes of the far side's word while no agent says what the link takes. */
function judged() {
    const now = Date.now();
    if (call.rates.knows(call.peer, now)) return;
    const poor = [...leftOut.audio.slice(-1), ...leftOut.video.slice(-1)].some((at) => now - at < QUALITY_EVERY_MS);
    step(applyReport(call.congestion, poor ? 'holding' : 'clean'));
}

/** How often and how large the next frame of `of` is; `null` while there is to be none. */
function shape(of) {
    if (of !== VIDEO) return of;
    if (videoPaused(call.congestion)) return { everyMs: VIDEO.everyMs, bytes: null };
    const { framerate, bitrateScale } = levelFor(call.congestion);
    return { everyMs: 1_000 / framerate, bytes: Math.round(VIDEO_BITS * bitrateScale / 8 / framerate) };
}

/** Asks until there is a session. One loop at a time. */
async function reopen(why) {
    if (call.opening) return;
    call.opening = true;
    note(`no media session: ${why}`);
    let wait = ASK_AGAIN_MS;
    for (;;) {
        const refused = await ask();
        if (refused === null) break;
        call.refusals += 1;
        call.lastRefusal = refused;
        await Promise.race([sleep(wait), new Promise((resolve) => { pathFound = resolve; })]);
        wait = Math.min(wait * 2, ASK_AGAIN_MAX_MS);
    }
    call.opening = false;
    note('media session open');
}

async function ask() {
    const id = crypto.randomUUID();
    call.asked.add(id);
    const answered = window.e2e.waitFor(['MediaSessionOpened', 'MediaSessionFailed'], OPEN_ANSWER_MS, (m) => Object.values(m)[0].request_id === id);
    await window.e2e.send({ MediaOpen: { request_id: id, cid: call.cid, peer_cid: call.peer, turn: call.turn, take_over: true, call_id: 'call-lab' } });
    try {
        const { MediaSessionFailed: failed } = await answered;
        return failed === undefined ? null : `${failed.refusal ?? 'refused'}: ${failed.message}`;
    } catch (error) {
        return error.message;
    }
}

function sendDue(stream, now) {
    while (stream.next <= now) {
        const { everyMs, bytes } = shape(stream.of);
        stream.next += everyMs;
        if (bytes === null) continue;
        const keyframe = stream.sent % stream.of.keyframeEvery === 0 || (stream.of === VIDEO && call.keyframeDue);
        if (stream.of === VIDEO && keyframe) call.keyframeDue = false;
        client.send_media_frame(String(call.cid), String(call.peer), stream.of.track, stream.of.kind,
            stream.sent * stream.of.ticks, keyframe ? KEYFRAME : 0, new Uint8Array(bytes), false);
        stream.sentAt.push(Date.now());
        stream.sent += 1;
    }
}

window.call = {
    /** Opens the call and starts sending; resolves once this end has its media session. */
    async start(cid, peer, turn) {
        call = { cid, peer, turn, asked: new Set(), opening: false, refusals: 0, lastRefusal: null, keyframeDue: false, congestion: INITIAL_CONGESTION, rates: new PictureRates(), routes: new PictureRoutes() };
        onEveryMessage(see);
        await reopen('the call starts');
        const streams = [AUDIO, VIDEO].map((of) => ({ of, sent: 0, sentAt: [], next: performance.now() }));
        call.streams = streams;
        call.timer = setInterval(() => { for (const stream of streams) sendDue(stream, performance.now()); }, 5);
        call.judging = setInterval(judged, QUALITY_EVERY_MS);
    },
    /** What this end heard, and what its agent said meanwhile. */
    end() {
        clearInterval(call.timer);
        clearInterval(call.judging);
        const [audio, video] = call.streams.map((stream) => stream.sent);
        const [audioAt, videoAt] = call.streams.map((stream) => stream.sentAt);
        return { heard, heardNumber, leftOut, events, sent: { audio, video }, sentAt: { audio: audioAt, video: videoAt }, refusals: call.refusals, lastRefusal: call.lastRefusal };
    },
};
