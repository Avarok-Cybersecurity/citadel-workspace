/**
 * The nginx UI image fills the page's citadel-tenant-domain from CITADEL_TENANT_DOMAIN, through a
 * sub_filter argument. docker/ui/16-validate-runtime-vars.sh must refuse an unset value (the page
 * will not guess one) and anything but a lowercase DNS name (a quote would end the argument and
 * become nginx configuration), and accept the value the Dockerfile states.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const VALIDATOR = join(ROOT, 'docker', 'ui', '16-validate-runtime-vars.sh');
const IMAGE_VALUE = /^ENV CITADEL_TENANT_DOMAIN=(\S+)$/m.exec(readFileSync(join(ROOT, 'docker', 'ui', 'Dockerfile'), 'utf8'))?.[1];

/** The validator with the image's other values, so only the tenant domain varies. */
const validate = (domain) => {
  const env = { PATH: process.env.PATH, AGENT_UPSTREAM: '127.0.0.1:12345', WS_PROXY_ENABLED: '0', LISTEN_ADDR: '0.0.0.0' };
  if (domain !== undefined) env.CITADEL_TENANT_DOMAIN = domain;
  return spawnSync('sh', [VALIDATOR], { env, encoding: 'utf8', timeout: 30_000 });
};

test('the image states work.avarok.net, and the validator accepts it', () => {
  assert.equal(IMAGE_VALUE, 'work.avarok.net');
  const r = validate(IMAGE_VALUE);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /tenant_domain=work\.avarok\.net/);
});

test('an unset or empty tenant domain is refused, not defaulted', () => {
  for (const domain of [undefined, '']) {
    const r = validate(domain);
    assert.notEqual(r.status, 0, `accepted ${JSON.stringify(domain)}`);
    assert.match(r.stdout + r.stderr, /CITADEL_TENANT_DOMAIN/);
  }
});

test('anything but a lowercase DNS name of two or more labels is refused', () => {
  for (const domain of ['localhost', 'Work.Avarok.net', "x'y.example", 'a.example"', 'https://work.avarok.net', 'work.avarok.net/', '-a.example', 'a..example']) {
    assert.notEqual(validate(domain).status, 0, `accepted ${domain}`);
  }
  assert.equal(validate('staging.avarok.net').status, 0);
});
