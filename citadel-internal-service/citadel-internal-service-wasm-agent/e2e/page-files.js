// What a page does with files, for the file E2E (files.mjs): the same requests the UI makes, to
// whichever agent the page is bound to. A file's content is a function of its seed and position,
// so a transfer of any size is made and checked without either end holding it.

const CHUNK = 1024 * 1024;

/** `len` bytes at `offset` of the file `seed`. */
export function contentAt(seed, offset, len) {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
        const at = offset + i;
        out[i] = Math.imul(at ^ (at >>> 11) ^ seed, 0x9e3779b1) >>> 24;
    }
    return out;
}

/** The path of every file in the browser store `backend` (an agent config's), partial ones too. */
export async function keptFiles(backend) {
    if (backend.kind === 'indexeddb') {
        const done = (request) => new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        const db = await done(indexedDB.open(backend.database));
        const keys = await done(db.transaction('files').objectStore('files').getAllKeys());
        db.close();
        // Large files are pieces under keys of their own; a name is a string.
        return keys.filter((key) => typeof key === 'string');
    }
    const found = [];
    const walk = async (dir, path) => {
        for await (const [name, handle] of dir.entries()) {
            // One removed while it is listed holds nothing.
            if (handle.kind === 'directory') await walk(handle, `${path}${name}/`).catch((e) => { if (e.name !== 'NotFoundError') throw e; });
            else found.push(`${path}${name}`);
        }
    };
    const root = await navigator.storage.getDirectory();
    await walk(await root.getDirectoryHandle(backend.root), '');
    return found;
}

/**
 * `send` posts a request; `answer(kinds, requestId)` resolves to the answer to it, or rejects.
 */
export function pageFiles(send, answer) {
    const ask = async (request, kinds) => {
        const id = Object.values(request)[0].request_id;
        const answered = answer(kinds, id);
        await send(request);
        return answered;
    };
    return {
        /** Stages the file `seed` of `size` bytes, as the UI's chunk loop does, up to `until`. */
        async stage(cid, name, seed, size, until = size) {
            const uploadId = crypto.randomUUID();
            let offset = 0;
            do {
                const data = contentAt(seed, offset, Math.min(CHUNK, size - offset));
                const got = await ask({ StageUploadChunk: { request_id: crypto.randomUUID(), cid, upload_id: uploadId,
                    file_name: name, total_size: BigInt(size), offset: BigInt(offset), data } },
                ['StageUploadChunkSuccess', 'StageUploadChunkFailure']);
                if (got.StageUploadChunkFailure) return { refused: got.StageUploadChunkFailure.message };
                offset += data.length;
            } while (offset < until);
            return { uploadId };
        },
        /** Sends a staged upload; resolves to the request's answer, not the transfer's end. */
        async sendStaged(cid, peerCid, uploadId, transferType) {
            const got = await ask({ SendFile: { request_id: crypto.randomUUID(), source: { StagedUpload: { upload_id: uploadId } },
                cid, peer_cid: peerCid, chunk_size: null, transfer_type: transferType } },
            ['SendFileRequestSuccess', 'SendFileRequestFailure']);
            return got.SendFileRequestFailure ? { refused: got.SendFileRequestFailure.message } : {};
        },
        /** Asks `peerCid` for the object held at `path` of this account's filesystem. */
        async pull(cid, peerCid, path) {
            const got = await ask({ DownloadFile: { request_id: crypto.randomUUID(), virtual_directory: path, security_level: null,
                delete_on_pull: false, cid, peer_cid: peerCid } }, ['DownloadFileSuccess', 'DownloadFileFailure']);
            return got.DownloadFileFailure ? { refused: got.DownloadFileFailure.message } : {};
        },
        /** Reads the file `transfer` saved back in chunks and compares it with the file `seed`. */
        async matches(cid, peerCid, savedPath, transfer, seed, size) {
            let offset = 0;
            do {
                const got = await ask({ ReadPulledFileChunk: { request_id: crypto.randomUUID(), cid, peer_cid: peerCid,
                    virtual_directory: savedPath, offset: BigInt(offset), max_len: CHUNK, object_id: transfer } },
                ['ReadPulledFileChunkSuccess', 'ReadPulledFileChunkFailure']);
                if (got.ReadPulledFileChunkFailure) return `refused: ${got.ReadPulledFileChunkFailure.message}`;
                const { total_size: total, data } = got.ReadPulledFileChunkSuccess;
                if (Number(total) !== size) return `${total} bytes, not ${size}`;
                const bytes = Uint8Array.from(Object.values(data));
                const want = contentAt(seed, offset, bytes.length);
                const bad = bytes.findIndex((b, i) => b !== want[i]);
                if (bad !== -1) return `byte ${offset + bad} differs`;
                if (bytes.length === 0 && offset < size) return `no bytes at ${offset} of ${size}`;
                offset += bytes.length;
            } while (offset < size);
            return 'same';
        },
    };
}
