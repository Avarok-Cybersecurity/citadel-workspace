/**
 * Which workflow and action files turn the VPN on in something people could be given
 * (scripts/check-releases-have-no-vpn.mjs). Pure.
 *
 * Each switch is one a build takes: the preview option of the agent's build script, the helper in
 * the Linux packages, and the page's flag. The release's packages take the helper its build leg made,
 * which makes one only for an agent with the VPN (scripts/build-agent-unix.sh), and nothing else.
 */
export const PREVIEW = '.github/workflows/vpn-linux.yml';
export const PACKAGES = '.github/actions/linux-agent-packages/action.yml';

const HELPER = { what: 'puts the VPN helper in the packages', on: /\bVPN_HELPER\b\s*[:=](?![ \t]*(?:''|"")?[ \t]*$)/m };
const SWITCHES = [
  { what: 'builds the agent with the VPN in it', on: /build-agent-unix\.sh\b[^\n]*--vpn-preview/ },
  { what: 'builds the page with the VPN section', on: /\bCITADEL_VPN\b\s*[:=]\s*["']?1/ },
];
/** The one way a package gets a helper: the file the build leg handed over, if it did. */
const HANDED_OVER = /^[ \t]*VPN_HELPER: \$\{\{ steps\.vpn-helper\.outputs\.path \}\}[ \t]*$/gm;
const FROM_THE_BUILD = /pattern: bin-vpn-helper-/;
const PUBLISHES = /\bgh release\b|softprops\/action-gh-release|\bwrangler\b|\bcontents:\s*write\b|\bpackages:\s*write\b|uses:\s*\.\/\.github\/actions\/build-agent\b/;

/** `files`: [{ file, text }]. One finding per switch on outside the preview, and per way the preview could publish. */
export function vpnReleaseFindings(files) {
  const bare = (text) => text.replace(/^\s*#.*$/gm, '').replace(/\\\n\s*/g, ' ');
  const named = (name) => files.find(({ file }) => file === name);
  const missing = [PREVIEW, PACKAGES].filter((name) => !named(name));
  if (missing.length > 0) return missing.map((name) => `${name} is not there: this check would hold nothing`);
  const preview = bare(named(PREVIEW).text);
  const findings = SWITCHES.filter(({ on }) => !on.test(preview))
    .map(({ what }) => `nothing in ${PREVIEW} ${what}: this check no longer knows how that is switched on`);
  const packages = bare(named(PACKAGES).text);
  if (packages.match(HANDED_OVER)?.length !== 1 || !FROM_THE_BUILD.test(packages)) findings.push(`${PACKAGES} does not take the VPN helper its build leg made: this check no longer knows how it gets one`);
  for (const { file, text } of files) {
    const read = file === PACKAGES ? bare(text).replace(HANDED_OVER, '') : bare(text);
    for (const { what, on } of file === PREVIEW ? [HELPER] : [...SWITCHES, HELPER]) {
      if (on.test(read)) findings.push(`${file} ${what}; ${what === HELPER.what ? `only ${PACKAGES} may, with the one the build made` : `only ${PREVIEW} may until the VPN is released`}`);
    }
  }
  const publishes = PUBLISHES.exec(preview);
  if (publishes) findings.push(`${PREVIEW} can publish (${publishes[0]}): it hands over workflow artefacts and nothing else`);
  return findings;
}
