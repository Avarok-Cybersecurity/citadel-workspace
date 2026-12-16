/**
 * Local actions in the jobs whose workspace becomes one folder (scripts/ci/workspace-is-folder.sh,
 * run by the generated workflows). Pure: the workflows and the files they name are passed in.
 *
 * That step replaces the checkout with the folder, so `./.github/actions/...` names the parent's
 * action before it and the folder's after it. Two ways that broke, or would:
 *
 * - An action used after it that only the parent has: "Can't find 'action.yml'".
 * - A parent action used before it that runs another action, or has a post step of its own. The
 *   runner reads a post step's action.yml again at the end of the job, when the parent's are gone:
 *   the Docker Hub login's nested docker/login-action failed the SDK suite's docker job that way,
 *   after every test had passed (job 153871821560).
 */
import { jobsOf } from './docker-hub-login.mjs';

const FOLDER_STEP = /workspace-is-folder\.sh\)?"?\s+_\s+([\w.-]+)/;
const LOCAL = /^\s*(?:- )?uses:\s*\.\/([\w./-]+?)\/?\s*$/;

/**
 * @param {Record<string, string>} workflows path -> text
 * @param {(path: string) => string | null} readFile a repository file's text, or null when there is none
 * @returns {{ offences: { file: string, line: number, why: string }[], folded: number }}
 */
export function foldedLocalActionOffences(workflows, readFile) {
  const offences = [];
  let folded = 0;
  for (const [file, text] of Object.entries(workflows)) {
    for (const job of jobsOf(text)) {
      const at = job.lines.findIndex((l) => FOLDER_STEP.test(l) && !/^\s*#/.test(l));
      if (at === -1) continue;
      folded += 1;
      const folder = FOLDER_STEP.exec(job.lines[at])[1];
      job.lines.forEach((line, i) => {
        const local = LOCAL.exec(line);
        if (!local || local[1].startsWith('.github/workflows/')) return;
        const where = { file, line: job.line + i + 1 };
        if (i > at) {
          if (readFile(`${folder}/${local[1]}/action.yml`) === null) {
            offences.push({ ...where, why: `job '${job.name}' uses ./${local[1]} after its workspace became ${folder}/, which has no such action` });
          }
          return;
        }
        const action = readFile(`${local[1]}/action.yml`);
        if (action === null) return;
        const nests = action.split('\n').some((l) => /^\s*(?:- )?uses:/.test(l) && !/^\s*#/.test(l));
        const posts = /^\s*post:/m.test(action);
        if (nests || posts) {
          offences.push({ ...where, why: `job '${job.name}' uses ./${local[1]} before its workspace becomes ${folder}/, and that action ${posts ? 'has a post step' : 'runs another action, which may have a post step'}: the runner reads its action.yml again at the end of the job, when it is gone` });
        }
      });
    }
  }
  return { offences, folded };
}
