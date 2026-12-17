/**
 * Which workflow jobs pull from Docker Hub without logging in as our account first
 * (.github/actions/docker-hub-login). Pure: the workflows and the scripts they run are passed in.
 *
 * Read as text, by lines, like the other workflow gates: the cheap-gates job installs nothing, and
 * the comments in a workflow are no part of what it runs.
 *
 * A job pulls when a line it runs pulls, or names a script or a local action that does (and the
 * scripts that action runs), read from disk. A pull before the login reads the runner image's own
 * Docker config, whose Docker Hub credential is refused, and enough refusals lock the runner's IP
 * out for everyone (run 49895454093). Service and job containers are pulled before the first step,
 * where no step can log in: they need `credentials:` of their own.
 */

export const LOGIN_ACTION = './.github/actions/docker-hub-login';

const PULLS = [
  /\bdocker\s+(pull|build|run|create)\b/,
  /\bdocker\s+buildx\s+(build|imagetools)\b/,
  /\bdocker\s+manifest\s+inspect\b/,
  /\bdocker\s+compose\b.*\s(up|build|pull|run|create)\b/,
  /\bdocker-compose\b.*\s(up|build|pull|run|create)\b/,
  /\buses:\s*docker\/build-push-action@/,
  /\buses:\s*docker:\/\//,
  /pull-base-images\.sh/,
];
const SCRIPT = /(?:^|[\s"'(=])((?:\.\/)?(?:scripts|deploy|docker|ci|tests?)\/[\w./-]+\.sh)\b/g;
const JOB = /^ {2}([A-Za-z0-9_-]+):\s*(#.*)?$/;
const LOGIN = /^\s*(?:- )?uses:\s*\.\/\.github\/actions\/docker-hub-login\s*$/;
const CALL = /^\s*uses:\s*\.\/\.github\/workflows\/([\w.-]+\.ya?ml)\s*$/;
const USERNAME = /^\s*username:\s*\$\{\{\s*secrets\.DOCKERHUB_USERNAME\s*\}\}\s*$/;
const TOKEN = /^\s*token:\s*\$\{\{\s*secrets\.DOCKERHUB_TOKEN\s*\}\}\s*$/;
const SECRET_NAMES = ['DOCKERHUB_USERNAME', 'DOCKERHUB_TOKEN'];

const comment = (line) => /^\s*#/.test(line);
const indentOf = (line) => /^ */.exec(line)[0].length;
/** Whether a line, not a comment, pulls from Docker Hub by itself. */
export const pullsText = (text) => !comment(text) && PULLS.some((re) => re.test(text));

/** The lines of a top-level key's block, `on` or `jobs`. */
function topLevel(lines, key) {
  const at = lines.findIndex((line) => line.startsWith(`${key}:`) || line.startsWith(`"${key}":`));
  if (at === -1) return { at: -1, lines: [] };
  let end = at + 1;
  while (end < lines.length && (lines[end].trim() === '' || comment(lines[end]) || indentOf(lines[end]) > 0)) end += 1;
  return { at, lines: lines.slice(at, end) };
}

/** Every job of a workflow: its name, the line it starts on (1-based) and its lines. */
export function jobsOf(text) {
  const lines = text.split('\n');
  const jobs = topLevel(lines, 'jobs');
  const out = [];
  jobs.lines.forEach((line, i) => {
    const match = JOB.exec(line);
    if (match) out.push({ name: match[1], line: jobs.at + i + 1, lines: [] });
    else if (out.length > 0) out[out.length - 1].lines.push(line);
  });
  return out;
}

/** The step block that starts at `at`: the `- ` line and everything indented deeper. */
function stepBlock(lines, at) {
  const dash = /^ *(?:- )?/.exec(lines[at])[0].length;
  const start = lines[at].trimStart().startsWith('- ') ? at : (() => { let s = at; while (s > 0 && !/^ *- /.test(lines[s])) s -= 1; return s; })();
  let end = start + 1;
  while (end < lines.length && (lines[end].trim() === '' || indentOf(lines[end]) >= dash)) end += 1;
  return lines.slice(start, end);
}

/** The scripts a line names. */
function scriptsOf(line) {
  return [...line.matchAll(SCRIPT)].map((m) => m[1].replace(/^\.\//, ''));
}

const LOCAL_ACTION = /^\s*(?:- )?uses:\s*\.\/([\w./-]+?)\/?\s*$/;

/**
 * Whether a line pulls, itself or through what it names: a step's script, or a step's local action
 * and the scripts that action runs. A script's own mentions of other scripts are not followed: a
 * test that runs the deploy script against bad input names it and pulls nothing.
 */
function linePulls(line, readScript, follow = { scripts: true, actions: true }) {
  if (comment(line)) return false;
  if (pullsText(line)) return true;
  const action = follow.actions ? LOCAL_ACTION.exec(line) : null;
  if (action && !LOGIN.test(line) && !action[1].startsWith('.github/workflows/')) {
    const body = readScript(`${action[1]}/action.yml`);
    if (body !== null && body.split('\n').some((l) => linePulls(l, readScript, { scripts: true, actions: false }))) return true;
  }
  if (!follow.scripts) return false;
  return scriptsOf(line).some((path) => {
    const body = readScript(path);
    return body !== null && body.split('\n').some(pullsText);
  });
}

/** Whether a workflow logs in as our account anywhere: it then needs the secrets passed to it. */
function needsSecrets(text) {
  const lines = text.split('\n');
  return lines.some((line, i) => LOGIN.test(line) && stepBlock(lines, i).some((l) => /^\s*as:\s*our-account\s*$/.test(l)));
}

/** Whether a called workflow declares both secrets, so a caller can pass them by name. */
function declares(text) {
  const on = topLevel(text.split('\n'), 'on').lines.join('\n');
  return /^ {2}workflow_call:/m.test(on) && SECRET_NAMES.every((name) => new RegExp(`^ {6}${name}:`, 'm').test(on));
}

/**
 * @param {Record<string, string>} workflows path -> text, every workflow of the repository
 * @param {(path: string) => string | null} readScript a script's text, or null when there is none
 * @returns {{ offences: { file: string, line: number, why: string }[], pulling: number }}
 */
export function dockerHubOffences(workflows, readScript) {
  const offences = [];
  let pulling = 0;
  const callees = new Map(Object.keys(workflows).filter((path) => needsSecrets(workflows[path])).map((path) => [path.split('/').pop(), path]));

  for (const [file, text] of Object.entries(workflows)) {
    for (const job of jobsOf(text)) {
      const call = job.lines.map((l) => CALL.exec(l)).find(Boolean);
      if (call && callees.has(call[1])) {
        const block = job.lines.join('\n');
        const inherits = /^ {4}secrets:\s*inherit\s*$/m.test(block);
        const passes = SECRET_NAMES.every((name) => new RegExp(`^ {6}${name}:\\s*\\$\\{\\{\\s*secrets\\.${name}\\s*\\}\\}\\s*$`, 'm').test(block));
        if (!inherits && !passes) offences.push({ file, line: job.line, why: `job '${job.name}' calls ${call[1]}, which logs in to Docker Hub, without passing it DOCKERHUB_USERNAME and DOCKERHUB_TOKEN (or secrets: inherit)` });
        if (!inherits && !declares(workflows[callees.get(call[1])])) offences.push({ file: callees.get(call[1]), line: 1, why: `${file} calls it without secrets: inherit, and it declares no DOCKERHUB_USERNAME and DOCKERHUB_TOKEN under on.workflow_call.secrets to be passed by name` });
      }
      for (const key of ['services', 'container']) {
        const at = job.lines.findIndex((l) => new RegExp(`^ {4}${key}:`).test(l));
        if (at !== -1 && !job.lines.slice(at).some((l) => /^\s+credentials:/.test(l))) {
          offences.push({ file, line: job.line + at + 1, why: `job '${job.name}' has a ${key} pulled before its first step, with no credentials: of its own` });
        }
      }
      const login = job.lines.findIndex((l) => LOGIN.test(l));
      if (login !== -1) {
        const block = stepBlock(job.lines, login);
        const as = block.map((l) => /^\s*as:\s*(\S+)\s*$/.exec(l)).find(Boolean)?.[1];
        const ours = as === 'our-account' && block.some((l) => USERNAME.test(l)) && block.some((l) => TOKEN.test(l));
        if (!ours && as !== 'a-stranger') offences.push({ file, line: job.line + login + 1, why: `job '${job.name}' runs ${LOGIN_ACTION} without as: our-account and both secrets (or as: a-stranger, anonymous on purpose)` });
      }
      const pull = job.lines.findIndex((l) => linePulls(l, readScript));
      if (pull === -1) continue;
      pulling += 1;
      if (login === -1 || login > pull) {
        offences.push({ file, line: job.line + pull + 1, why: `job '${job.name}' pulls from Docker Hub with no ${LOGIN_ACTION} step before it` });
      }
    }
  }
  return { offences, pulling };
}
