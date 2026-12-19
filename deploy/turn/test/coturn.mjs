/**
 * A real coturn on loopback with the configuration production renders, for the tests here. Only
 * what loopback makes impossible is changed: the addresses, the ports, a throwaway certificate, and
 * the loopback peers production refuses. Needs `turnserver` (CITADEL_TURNSERVER_BIN, or on PATH).
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { render } from "../render.mjs";
import { turnCredential } from "../probe/credentials.mjs";
import { connect, md5 } from "../probe/links-node.mjs";
import { TurnClient } from "../probe/turn-client.mjs";

export const inventory = () => JSON.parse(readFileSync(new URL("../inventory.json", import.meta.url), "utf8"));
export const SECRET = "only-these-tests-use-this";
export const soon = (seconds = 600) => Math.floor(Date.now() / 1000) + seconds;
const binary = () => process.env.CITADEL_TURNSERVER_BIN ?? "turnserver";

async function freePort() {
  const server = net.createServer();
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address();
  await new Promise((ok) => server.close(ok));
  return port;
}

const LOOPBACK = { 4: "127.0.0.1", 6: "::1" };

export async function startCoturn({ settings = {}, webtransport = false, extra = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "citadel-turn-"));
  const [plain, tls] = [await freePort(), await freePort()];
  const file = (name) => join(dir, name);
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1", "-subj", "/CN=localhost",
    "-addext", "subjectAltName=DNS:localhost", "-keyout", file("key.pem"), "-out", file("cert.pem")], { stdio: "ignore" });
  const server = inventory().servers[0];
  const swap = {
    "listening-port": plain, "tls-listening-port": tls, cert: file("cert.pem"), pkey: file("key.pem"), "log-file": file("log"), ...settings,
  };
  const relays = inventory();
  relays.servers[0].webtransport = webtransport;
  const conf = render(relays, server.id)["turnserver.conf"]
    .replaceAll(`=${server.ipv4}\n`, `=${LOOPBACK[4]}\n`)
    .replaceAll(`=${server.ipv6}\n`, `=${LOOPBACK[6]}\n`);
  const lines = conf.split("\n").map((line) => (line.split("=")[0] in swap ? `${line.split("=")[0]}=${swap[line.split("=")[0]]}` : line));
  const local = [`static-auth-secret=${SECRET}`, `pidfile=${file("pid")}`, "allow-loopback-peers", `allowed-peer-ip=${LOOPBACK[4]}`, `allowed-peer-ip=${LOOPBACK[6]}`, ...extra];
  writeFileSync(file("conf"), [...lines, ...local, ""].join("\n"));
  const child = spawn(binary(), ["-c", file("conf")], { stdio: "ignore" });
  const gone = new Promise((ok) => child.once("exit", ok));
  child.once("error", () => {});
  for (const deadline = Date.now() + 10_000; ; await sleep(50)) {
    if (await answers(tls)) break;
    if (Date.now() > deadline || child.exitCode !== null) throw new Error(`coturn did not start: ${logOf(file("log"))}`);
  }
  const ports = { udp: plain, tcp: plain, tls };
  const ca = readFileSync(file("cert.pem"));
  const link = (transport, { family = 4, timeoutMs = 3000 }) =>
    connect({ transport, host: "localhost", ip: LOOPBACK[family], port: ports[transport], family, ca, timeoutMs });
  /** A client with credentials this server accepts, unless the test names others. */
  const client = async (transport, { family = 4, secret = SECRET, label = "test.member", expiresAt = soon(), timeoutMs = 3000 } = {}) =>
    new TurnClient(await link(transport, { family, timeoutMs }), { credential: await turnCredential(secret, label, expiresAt), md5, timeoutMs });
  return {
    ports,
    client,
    link,
    stun: (family) => ({ ip: LOOPBACK[family], port: plain }),
    log: () => logOf(file("log")),
    async stop() {
      child.kill("SIGKILL");
      await gone;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const logOf = (path) => { try { return readFileSync(path, "utf8"); } catch { return "(no log)"; } };
const answers = (port) =>
  new Promise((ok) => {
    const socket = net.connect(port, "127.0.0.1", () => (socket.destroy(), ok(true)));
    socket.once("error", () => ok(false));
  });
