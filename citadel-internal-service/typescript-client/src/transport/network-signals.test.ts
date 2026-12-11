/**
 * The browser's network signals, over real EventTargets standing in for the window, the document
 * and `navigator.connection`: node has none of the three, and the events are all the code reads.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { browserNetworkSignals, type NetworkHintReason } from './network-signals.js';

function surfaces(connection: boolean): { window: EventTarget; document: EventTarget & { visibilityState: string }; connection: EventTarget | undefined } {
    const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    return { window: new EventTarget(), document, connection: connection ? new EventTarget() : undefined };
}

describe('browserNetworkSignals', () => {
    it('reports going offline and back, a connection change, and the page shown again', () => {
        const s = surfaces(true);
        const heard: NetworkHintReason[] = [];
        const stop = browserNetworkSignals(s).subscribe((r) => heard.push(r));
        s.window.dispatchEvent(new Event('offline'));
        s.window.dispatchEvent(new Event('online'));
        s.connection?.dispatchEvent(new Event('change'));
        s.document.visibilityState = 'hidden';
        s.document.dispatchEvent(new Event('visibilitychange'));
        s.document.visibilityState = 'visible';
        s.document.dispatchEvent(new Event('visibilitychange'));
        assert.deepEqual(heard, ['offline', 'online', 'connection_changed', 'shown'], 'hiding the page is not a hint');
        stop();
        s.window.dispatchEvent(new Event('online'));
        s.connection?.dispatchEvent(new Event('change'));
        s.document.dispatchEvent(new Event('visibilitychange'));
        assert.equal(heard.length, 4, 'nothing after unsubscribing');
    });

    it('works where the browser has no navigator.connection (Safari)', () => {
        const s = surfaces(false);
        const heard: NetworkHintReason[] = [];
        browserNetworkSignals(s).subscribe((r) => heard.push(r));
        s.window.dispatchEvent(new Event('online'));
        assert.deepEqual(heard, ['online']);
    });
});
