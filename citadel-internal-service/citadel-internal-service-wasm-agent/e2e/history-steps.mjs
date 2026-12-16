// Conversations as the UI uses them: each step is one request and its answer.
import { act, step } from './drive.mjs';

/** Sends `{[kind]: fields}` from `who` about `peer`, and resolves to its answer. */
async function ask(who, peer, kind, fields, answers, ms) {
    return who.page.evaluate(async ([k, c, p, f, kinds, t]) => {
        const request_id = crypto.randomUUID();
        const own = k === 'ConversationList' ? { cid: BigInt(c) } : { cid: BigInt(c), peer_cid: BigInt(p) };
        await window.e2e.send({ [k]: { request_id, ...own, ...f } });
        const answer = await window.e2e.waitFor(kinds, t, (m) => Object.values(m)[0].request_id === request_id);
        return JSON.stringify(answer, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
    }, [kind, String(who.cid), String(peer.cid), fields, answers, ms]).then(JSON.parse);
}

async function changed(who, peer, kind, fields, ms) {
    const answer = await ask(who, peer, kind, fields, ['ConversationUpdated', 'ConversationFailure'], ms);
    const [variant, body] = Object.entries(answer)[0];
    if (variant !== 'ConversationUpdated') throw new Error(`${who.name} ${kind}: ${JSON.stringify(body)}`);
    return body;
}

/** What `who`'s agent has of the conversation with `peer`, and where it says the rest is. */
export async function conversation(who, peer, ms) {
    const read = async (page) => {
        const answer = await ask(who, peer, 'ConversationPage', { page }, ['ConversationPageResponse', 'ConversationFailure'], ms);
        if (!answer.ConversationPageResponse) throw new Error(`${who.name} ConversationPage: ${JSON.stringify(answer)}`);
        return answer.ConversationPageResponse;
    };
    const newest = await read(null);
    const messages = [];
    for (let n = 0; n <= (newest.metadata?.latestPage ?? -1); n += 1) messages.push(...((await read(n)).page?.messages ?? []));
    return { messages, earlier: newest.earlier, unread: newest.metadata?.unreadCount ?? 0 };
}

/** The conversation in one line: each message's text, with "*" if edited, its reactions and status. */
export function line({ messages }) {
    return messages.map((m) => `${m.content}${m.edited_at ? '*' : ''}${(m.reactions ?? []).filter((r) => r.active).map((r) => r.emoji).join('')}`).join(' | ');
}

/** What `from`'s own copy says once `to`'s agent acknowledged it (kernel/conversations/acknowledged.rs). */
const ACKNOWLEDGED = ['delivered', 'read'];

/**
 * `from` says `content`; resolves once `to` has it and `from` was told so, to the message's id.
 * Until then `from`'s agent repeats it: an agent of `to`'s stopped in between leaves it to be
 * delivered again to the agent `to` goes on with, which then has it too.
 */
export async function says(from, to, content, ms) {
    await act(from.page, `() => ({ ConversationSend: { request_id: crypto.randomUUID(), cid: ${from.cid}n, peer_cid: ${to.cid}n,
        content: ${JSON.stringify(content)}, message_type: 'text', reply_to: null, mentions: null, attachments: null,
        document_id: null, document_title: null, security_level: 'Standard' } })`);
    const got = await arrives(to, from, (m) => m.content === content, `${to.name} never got "${content}"`, ms);
    await arrives(from, to, (m) => m.id === got.id && ACKNOWLEDGED.includes(m.status), `${from.name} was never told "${content}" arrived`, ms);
    step(to.name, `has "${content}"`);
    return got.id;
}

/** The first message of `who`'s conversation with `peer` that is `wanted`, once there is one. */
async function arrives(who, peer, wanted, what, ms) {
    const deadline = Date.now() + ms;
    for (;;) {
        const found = (await conversation(who, peer, ms)).messages.find(wanted);
        if (found) return found;
        if (Date.now() > deadline) throw new Error(what);
        await new Promise((r) => setTimeout(r, 250));
    }
}

export const edits = (who, peer, id, contents, ms) => changed(who, peer, 'ConversationEdit', { message_id: id, contents }, ms);
export const deletes = (who, peer, id, ms) => changed(who, peer, 'ConversationDelete', { message_id: id }, ms);
export const reacts = (who, peer, id, emoji, ms) => changed(who, peer, 'ConversationReact', { message_id: id, emoji, active: true }, ms);
export const reads = (who, peer, ms) => changed(who, peer, 'ConversationMarkRead', {}, ms);
export const clears = (who, peer, ms) => changed(who, peer, 'ConversationClear', {}, ms);

/** The peers whose conversations the in-page agent says are with the installed one. */
export async function listedElsewhere(who, ms) {
    const answer = await ask(who, who, 'ConversationList', {}, ['ConversationListResponse', 'ConversationFailure'], ms);
    return (answer.ConversationListResponse?.with_installed_agent ?? []).map(BigInt);
}
