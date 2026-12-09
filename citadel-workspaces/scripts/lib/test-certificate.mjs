/**
 * A certificate chain made for one end-to-end run, in the run's temp directory: a throwaway
 * authority and a server certificate it signs for one hostname. The server certificate is an end
 * entity (CA:FALSE, serverAuth), as a deployed server's is, so a verifier that checks the chain
 * properly accepts it once told to trust this authority and nothing else. A self-signed CA
 * certificate served as the server's own is refused by rustls (CaUsedAsEndEntity).
 *
 * Returns the files and the base64 SHA-256 of the server key (SPKI), which Chromium's
 * --ignore-certificate-errors-spki-list takes so it trusts this server certificate alone.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const openssl = (args) => execFileSync('openssl', args, { stdio: ['ignore', 'pipe', 'pipe'] });

export function makeTestCertificate(dir, host) {
  const file = (name) => join(dir, name);
  const ec = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];
  openssl(['req', '-x509', ...ec, '-days', '1', '-subj', `/CN=end-to-end run authority for ${host}`,
    '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign',
    '-keyout', file('ca-key.pem'), '-out', file('ca.pem')]);
  openssl(['req', ...ec, '-subj', `/CN=${host}`, '-keyout', file('key.pem'), '-out', file('server.csr')]);
  writeFileSync(file('server.ext'), [
    'basicConstraints=critical,CA:FALSE', 'keyUsage=critical,digitalSignature', 'extendedKeyUsage=serverAuth',
    `subjectAltName=DNS:${host}`, '',
  ].join('\n'));
  openssl(['x509', '-req', '-in', file('server.csr'), '-CA', file('ca.pem'), '-CAkey', file('ca-key.pem'),
    '-CAcreateserial', '-days', '1', '-extfile', file('server.ext'), '-out', file('cert.pem')]);
  const spkiDer = execFileSync('openssl', ['pkey', '-pubin', '-outform', 'der'],
    { input: openssl(['x509', '-in', file('cert.pem'), '-pubkey', '-noout']) });
  const spki = execFileSync('openssl', ['dgst', '-sha256', '-binary'], { input: spkiDer }).toString('base64');
  return { cert: file('cert.pem'), key: file('key.pem'), authority: file('ca.pem'), spki };
}
