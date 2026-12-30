/**
 * What the WebRTC page host needs of the browser, and the bridge's messages. The messages
 * mirror `rtc_wire.rs` in citadel-internal-service-wasm-agent; the host is rtc-page-host.ts.
 *
 * The interfaces are the subset of RTCPeerConnection, RTCDataChannel and MessagePort the host
 * uses, so the real objects satisfy them and tests can stand in for them.
 */

import type { IceServer } from '../types/IceServer.js';

export type WireChannel = 'reliable' | 'unreliable';

/** `rtc_wire.rs`'s WireIceServer carries the generated IceServer's fields, field for field. */
export type WireIceServer = IceServer;

export interface WireCandidate {
    candidate: string;
    sdp_mid: string | null;
    sdp_mline_index: number | null;
}

export interface WireDescription {
    sdp: string;
    ice_candidates: WireCandidate[];
}

/** `rtc_wire.rs`'s WireRoute: between the devices, or through a TURN relay at one end or both. */
export type WireRoute = 'direct' | 'relayed' | 'relayed_both';

/** `rtc_wire.rs`'s WireRelay: the TURN server this end's half of the route runs on, as far as the browser says. */
export interface WireRelay {
    url: string | null;
    transport: 'udp' | 'tcp' | 'tls' | null;
}

/** `rtc_wire.rs`'s WireFailure: a failure the protocol names, beside a reply's error text. */
export type WireFailure = { no_ice_candidates: { deadline_ms: number } };

/** From the worker. */
export type WorkerToPage =
    | { op: 'create'; peer: number; ice_servers: WireIceServer[]; relay_only: boolean; role: 'initiator' | 'responder'; unreliable: boolean; gather_deadline_ms: number; /** Absent from a worker of before `round_trip`, which refuses it. */ round_trips?: boolean }
    | { op: 'offer'; id: number; peer: number }
    | { op: 'accept'; id: number; peer: number; offer: WireDescription }
    | { op: 'answer'; id: number; peer: number; answer: WireDescription }
    | { op: 'open'; id: number; peer: number; channel: WireChannel }
    /** `with_relay` is absent from a worker of before the question, which takes no `relay` in the reply. */
    | { op: 'route'; id: number; peer: number; with_relay?: boolean }
    | { op: 'send'; peer: number; channel: WireChannel; data: ArrayBuffer }
    | { op: 'close_channel'; peer: number; channel: WireChannel }
    | { op: 'close'; peer: number };

/** To the worker. A `message`'s `data` is transferred, not copied. */
export type PageToWorker =
    | { kind: 'reply'; id: number; error: string | null; failure: WireFailure | null; description: WireDescription | null; route: WireRoute | null; relay?: WireRelay | null }
    | { kind: 'message'; peer: number; channel: WireChannel; data: ArrayBuffer }
    /** One unreliable `send` left this page's buffer, or was refused: one for each. */
    | { kind: 'sent'; peer: number }
    /** The connection's round trip while datagrams are sent, as the browser measures it. */
    | { kind: 'round_trip'; peer: number; millis: number }
    | { kind: 'closed'; peer: number; channel: WireChannel }
    | { kind: 'error'; peer: number; channel: WireChannel; reason: string };

export interface RtcEventTarget {
    addEventListener(type: string, listener: (event: unknown) => void, options?: { once: boolean }): void;
}

export interface DataChannelLike extends RtcEventTarget {
    readonly readyState: string;
    binaryType: string;
    /** Bytes the browser holds unsent, and the amount at which `bufferedamountlow` fires. */
    readonly bufferedAmount: number;
    bufferedAmountLowThreshold: number;
    send(data: ArrayBuffer): void;
    close(): void;
}

export interface IceCandidateLike {
    candidate: string;
    sdpMid: string | null;
    sdpMLineIndex: number | null;
}

export interface PeerConnectionLike extends RtcEventTarget {
    readonly connectionState: string;
    createDataChannel(
        label: string,
        init: { ordered: boolean; maxRetransmits?: number; negotiated?: boolean; id?: number },
    ): DataChannelLike;
    /** Set once the peer was met. */
    readonly remoteDescription: unknown;
    createOffer(options: { iceRestart: boolean }): Promise<{ sdp?: string }>;
    createAnswer(): Promise<{ sdp?: string }>;
    setLocalDescription(description: { type: 'offer' | 'answer'; sdp: string }): Promise<void>;
    setRemoteDescription(description: { type: 'offer' | 'answer'; sdp: string }): Promise<void>;
    addIceCandidate(candidate: IceCandidateLike): Promise<void>;
    /** An RTCStatsReport: statistics objects by id. */
    getStats(): Promise<{ values(): Iterable<unknown> }>;
    close(): void;
}

export interface PeerConnectionConfig {
    iceServers: { urls: string[]; username?: string; credential?: string }[];
    iceTransportPolicy: 'all' | 'relay';
}

/** The page's end of the bridge's MessageChannel. */
export interface BridgePortLike {
    postMessage(message: unknown, transfer: ArrayBuffer[]): void;
    onmessage: ((event: { data: unknown }) => void) | null;
    close(): void;
}

/** Everything the page host is given (SBIO): how to make a peer connection here. */
export interface RtcPageHostDeps {
    /** On a page: `(config) => new RTCPeerConnection(config)`. */
    createPeerConnection(config: PeerConnectionConfig): PeerConnectionLike;
    /** On a page: `() => new MessageChannel()`; port2 goes to the worker. */
    createMessageChannel(): { port1: BridgePortLike; port2: unknown };
}
