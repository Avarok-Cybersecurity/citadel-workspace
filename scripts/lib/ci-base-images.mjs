/**
 * Which images CI takes from Docker Hub, and whether each GHCR copy it takes instead is one
 * copy-ci-base-images.yml makes, by the same digest.
 *
 * A Docker Hub outage refused `rustlang/rust:nightly-bookworm-slim@sha256:5061cd2c...` (mirror.gcr.io
 * never held that digest), and Docker Hub's pull limit refused `postgres:latest` to master's SDK
 * suite: every stack job and every deploy stopped before a test ran. So every image CI pulls comes
 * from ghcr.io/avarok-cybersecurity/ci-base/, pinned by digest, and its Docker Hub reference lives
 * only in the copy workflow. Read here: Dockerfile FROM and `# syntax=`, YAML `image:` and
 * `container:` (compose files, workflow services), `uses: docker://`, actions known to pull from
 * Docker Hub, and the image of every `docker run|create|pull` in a workflow, action or script.
 */

export const COPY_WORKFLOW = '.github/workflows/copy-ci-base-images.yml';
export const GHCR_PREFIX = 'ghcr.io/avarok-cybersecurity/ci-base/';

/** Image names that look like Docker Hub references but are not pulled by CI, and why. */
export const NOT_PULLED_BY_CI = new Map([
  ['citadel-workspace-ui:latest', 'built by the same job from docker/ui and tagged locally'],
  ['cloudflare/cloudflared:${CLOUDFLARED_TAG:-2026.8.3}', 'profile-gated in docker-compose.production.yml; CI never starts it'],
]);

/** Actions that start a container from Docker Hub themselves, out of reach of any reference here. */
const HUB_ACTIONS = /^(supercharge\/redis-github-action|harmon758\/postgresql-action|getong\/[a-z-]+-action)@/;

const DIGEST = /@(sha256:[0-9a-f]{64})$/;
const BOOLEAN_FLAGS = new Set(['--rm', '-d', '--detach', '-i', '-t', '-it', '-ti', '--init', '--privileged', '-q', '--quiet', '--read-only', '--all-tags', '-a']);

/** True when a reference names Docker Hub: no registry host, or docker.io/ itself. */
export function isDockerHub(ref) {
  if (ref.startsWith('docker.io/')) return true;
  const slash = ref.indexOf('/');
  if (slash < 0) return true;
  const first = ref.slice(0, slash);
  return !(first.includes('.') || first.includes(':') || first === 'localhost');
}

const unquote = (s) => s.replace(/^["']|["']$/g, '');

/** Every image a Dockerfile pulls: `# syntax=` frontends and FROM refs that are not stages. */
export function pulledImages(text) {
  const stages = new Set();
  const images = [];
  for (const line of text.split('\n')) {
    const syntax = line.match(/^\s*#\s*syntax=(\S+)/);
    if (syntax) images.push(syntax[1]);
    const from = line.match(/^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i);
    if (!from) continue;
    const [, ref, stage] = from;
    if (!ref.startsWith('$') && !stages.has(ref)) images.push(ref);
    if (stage) stages.add(stage);
  }
  return images;
}

/** Shell words, quotes kept together ('redis-cli ping' is one word). */
const words = (s) => [...s.matchAll(/"[^"]*"|'[^']*'|\S+/g)].map((m) => m[0]);

/** The image of each `docker run|create|pull` in shell text, continuation lines joined, comments out. */
export function commandImages(text) {
  const images = [];
  const code = text.replace(/\\\n/g, ' ').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  for (const m of code.matchAll(/\bdocker[ \t]+(?:container[ \t]+)?(run|create|pull)[ \t]+([^\n;|&]*)/g)) {
    const tokens = words(m[2].trim());
    for (let i = 0; i < tokens.length; i += 1) {
      const t = tokens[i];
      if (t.startsWith('-')) {
        if (!t.includes('=') && !BOOLEAN_FLAGS.has(t)) i += 1;
        continue;
      }
      const ref = unquote(t);
      if (ref && !ref.startsWith('$') && !ref.startsWith('`')) images.push(ref);
      break;
    }
  }
  return images;
}

/**
 * `image:` and `container:` values, `uses: docker://` refs, and actions that pull from Docker Hub.
 * In a workflow, `image:` is also a common matrix key (`image: server`), so there only a value
 * that reads as a reference (a tag or a path) counts; in a compose file every one does.
 */
export function yamlImages(text, workflow) {
  const images = [];
  const actions = [];
  for (const line of text.split('\n')) {
    const image = line.match(/^\s*(?:-\s+)?(?:image|container):\s*(\S+)\s*(?:#.*)?$/);
    const ref = image ? unquote(image[1]) : '';
    if (ref && !ref.startsWith('$') && ref !== '|' && (!workflow || /[:/]/.test(ref))) images.push(ref);
    const uses = line.match(/^\s*(?:-\s+)?uses:\s*(\S+)/);
    if (uses?.[1].startsWith('docker://')) images.push(uses[1].slice('docker://'.length));
    else if (uses && HUB_ACTIONS.test(uses[1])) actions.push(uses[1]);
  }
  return { images: [...images, ...commandImages(text)], actions };
}

/** The `docker.io/<path>:<tag>@sha256:<digest>` lines the copy workflow copies. */
export function copiedSources(workflowText) {
  return new Set(
    [...workflowText.matchAll(/^\s*docker\.io\/(\S+@sha256:[0-9a-f]{64})\s*$/gm)].map((m) => m[1]),
  );
}

/** What each kind of file pulls. */
function imagesOf(path, text) {
  if (/(^|\/)Dockerfile(\.[^/]+)?$/.test(path)) return { images: pulledImages(text), actions: [] };
  if (/\.ya?ml$/.test(path)) return yamlImages(text, /(^|\/)\.github\//.test(path));
  return { images: commandImages(text), actions: [] };
}

/** Offences across `files` ({ path: text }) against the copy workflow's text. */
export function baseImageOffences(files, workflowText) {
  const sources = copiedSources(workflowText);
  const offences = [];
  const seen = new Set();
  for (const [path, text] of Object.entries(files)) {
    if (path === COPY_WORKFLOW) continue;
    const { images, actions } = imagesOf(path, text);
    for (const action of actions) {
      offences.push({ path, ref: action, why: 'starts a container from Docker Hub itself: run the GHCR copy with `docker run` instead' });
    }
    const copies = [...text.matchAll(new RegExp(`${GHCR_PREFIX.replace(/[./]/g, '\\$&')}[^\\s"'\`)]+`, 'g'))].map((m) => m[0]);
    for (const ref of new Set([...images, ...copies])) {
      seen.add(ref);
      if (ref.startsWith(GHCR_PREFIX)) {
        if (!DIGEST.test(ref)) {
          offences.push({ path, ref, why: 'names a GHCR copy without its digest, so nothing proves it is what Docker Hub served' });
        } else if (!sources.has(ref.slice(GHCR_PREFIX.length))) {
          offences.push({ path, ref, why: `is not a copy ${COPY_WORKFLOW} makes: add its Docker Hub source there, by the same digest, and dispatch it` });
        }
      } else if (isDockerHub(ref) && !NOT_PULLED_BY_CI.has(ref)) {
        offences.push({ path, ref, why: `pulls from Docker Hub: pin its digest in ${COPY_WORKFLOW}, dispatch it, and name ${GHCR_PREFIX}<same path>@<digest>` });
      }
    }
  }
  for (const ref of NOT_PULLED_BY_CI.keys()) {
    if (!seen.has(ref)) offences.push({ path: 'scripts/lib/ci-base-images.mjs', ref, why: 'is listed in NOT_PULLED_BY_CI but nothing names it: remove it' });
  }
  return offences;
}
