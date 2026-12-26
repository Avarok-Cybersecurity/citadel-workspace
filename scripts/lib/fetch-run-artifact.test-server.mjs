// A stand-in for the GitHub artifacts API and the blob storage its zip URL redirects to, for
// scripts/lib/fetch-run-artifact.test.sh. Prints its port, then serves until killed.
//
//   GET /repos/o/r/actions/runs/7/artifacts?name=...  -> the listing in $LIST_FILE
//   GET /repos/o/r/actions/artifacts/<id>/zip         -> 302 to /blob/<id>, as GitHub does
//   GET /blob/<id>                                    -> the bytes of $ZIP_FILE
//
// The blob honours a single "bytes=N-" Range with 206 unless RANGE=ignore, which answers 200 with
// the whole body. The first CUT_TIMES blob responses stop after CUT_AFTER body bytes: by closing
// the socket (CUT_MODE=close) or by going silent with the socket open (CUT_MODE=stall). The first
// CORRUPT_TIMES blob responses send every byte inverted. Each blob response appends one line to
// $LOG_FILE: "<status> <range header or -> <body bytes sent>".
import { appendFileSync, readFileSync } from 'node:fs';
import http from 'node:http';

const env = (k) => {
  const v = process.env[k];
  if (v === undefined) throw new Error(`fetch-run-artifact test server: ${k} is not set`);
  return v;
};
const zip = readFileSync(env('ZIP_FILE'));
const listing = readFileSync(env('LIST_FILE'));
const logFile = env('LOG_FILE');
const ignoreRange = env('RANGE') === 'ignore';
const cutTimes = Number(env('CUT_TIMES'));
const cutAfter = Number(env('CUT_AFTER'));
const cutMode = env('CUT_MODE');
const corruptTimes = Number(env('CORRUPT_TIMES'));
let blobs = 0;
const held = [];

function serveBlob(req, res) {
  blobs += 1;
  const header = req.headers.range;
  const m = /^bytes=(\d+)-$/.exec(header ?? '');
  const from = !ignoreRange && m ? Number(m[1]) : 0;
  if (from > zip.length) {
    res.writeHead(416, { 'Content-Range': `bytes */${zip.length}` }).end();
    appendFileSync(logFile, `416 ${header ?? '-'} 0\n`);
    return;
  }
  let body = zip.subarray(from);
  if (blobs <= corruptTimes) body = Buffer.from(body.map((b) => b ^ 0xff));
  const status = from > 0 ? 206 : 200;
  const headers = { 'Content-Length': body.length, 'Accept-Ranges': ignoreRange ? 'none' : 'bytes' };
  if (status === 206) headers['Content-Range'] = `bytes ${from}-${zip.length - 1}/${zip.length}`;
  res.writeHead(status, headers);
  const cut = blobs <= cutTimes && cutAfter < body.length;
  const sent = cut ? body.subarray(0, cutAfter) : body;
  appendFileSync(logFile, `${status} ${header ?? '-'} ${sent.length}\n`);
  if (!cut) return void res.end(sent);
  res.write(sent, () => {
    if (cutMode === 'close') res.socket.destroy();
    else held.push(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (/^\/repos\/[^/]+\/[^/]+\/actions\/runs\/\d+\/artifacts$/.test(url.pathname)) {
    return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(listing);
  }
  const z = /^\/repos\/[^/]+\/[^/]+\/actions\/artifacts\/(\d+)\/zip$/.exec(url.pathname);
  if (z) return void res.writeHead(302, { Location: `/blob/${z[1]}`, 'Content-Length': 0 }).end();
  if (/^\/blob\/\d+$/.test(url.pathname)) return serveBlob(req, res);
  res.writeHead(404).end();
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
