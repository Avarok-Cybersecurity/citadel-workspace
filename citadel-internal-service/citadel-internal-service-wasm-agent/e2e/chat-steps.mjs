// Chat messages as the UI sends and reads them, through the agent's own conversation store.
import { act, DIRECT_PATH, TENANT_HOST_SUFFIX, openAgent, openE2ePage, step, stunServers } from './drive.mjs';

/** The in-page agent's settings on `backend`, against the local STUN stub; the lease in ms. */
export const inPage = (backend, leaseTtlMs) => ({ stun_servers: stunServers(), backend,
    server_certificate: 'self_signed_accepted', store_lock_wait_ms: 3_000, role: { kind: 'active', lease_ttl_ms: leaseTtlMs },
    webrtc: 'none', direct_path: DIRECT_PATH, tenant_host_suffix: TENANT_HOST_SUFFIX });

/**
 * The other side of a chat: an in-page agent in a page of its own, or, where `BOB_AGENT` names the
 * WebSocket URL of a running agent (any released one, say), that agent.
 */
export async function openBob(context, origin, agent, readyMs) {
    const url = process.env.BOB_AGENT;
    if (!url) return { name: 'bob', ...(await openAgent(context, origin, 'bob', agent, readyMs)) };
    const page = await context.newPage();
    await openE2ePage(page, origin, 'bob');
    await page.evaluate(([u, a, ms]) => window.e2e.bindInstalled(u, a, ms), [url, agent, readyMs]);
    step('bob', `on the agent at ${url}`);
    return { name: 'bob', page };
}

/** What `who`'s agent has of the newest page of the conversation with `peer`. */
export async function newest(who, peer, ms) {
    return who.page.evaluate(async ([c, p, t]) => {
        const request_id = crypto.randomUUID();
        await window.e2e.send({ ConversationPage: { request_id, cid: BigInt(c), peer_cid: BigInt(p), page: null } });
        const answer = await window.e2e.waitFor(['ConversationPageResponse', 'ConversationFailure'], t, (m) => Object.values(m)[0].request_id === request_id);
        if (!answer.ConversationPageResponse) throw new Error(`ConversationPage: ${answer.ConversationFailure.message}`);
        return (answer.ConversationPageResponse.page?.messages ?? []).map((m) => ({ id: m.id, content: m.content, status: m.status }));
    }, [String(who.cid), String(peer.cid), ms]);
}

async function has(who, peer, wanted, what, ms) {
    const deadline = Date.now() + ms;
    for (;;) {
        const found = (await newest(who, peer, ms)).find(wanted);
        if (found) return found;
        if (Date.now() > deadline) throw new Error(what);
        await new Promise((r) => setTimeout(r, 250));
    }
}

/** `from` says `content`; resolves once `to` has it and `from` was told so, to the message's id. */
export async function says(from, to, content, ms) {
    await act(from.page, `() => ({ ConversationSend: { request_id: crypto.randomUUID(), cid: ${from.cid}n, peer_cid: ${to.cid}n,
        content: ${JSON.stringify(content)}, message_type: 'text', reply_to: null, mentions: null, attachments: null,
        document_id: null, document_title: null, security_level: 'Standard' } })`);
    const got = await has(to, from, (m) => m.content === content, `${to.name} never got "${content}"`, ms);
    await has(from, to, (m) => m.id === got.id && m.status !== 'sending' && m.status !== 'sent', `${from.name} was never told "${content}" arrived`, ms);
    step(to.name, `has "${content}"`);
    return got.id;
}
