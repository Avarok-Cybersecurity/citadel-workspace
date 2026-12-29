/**
 * Which workflow and action files turn the VPN on in something people could be given
 * (scripts/check-releases-have-no-vpn.mjs). Pure.
 *
 * Each switch is one a build takes: the preview option of the agent's build script, the helper in
 * the Linux packages, and the page's flag.
 */
export const PREVIEW = '.github/workflows/vpn-linux.yml';

const SWITCHES = [
  { what: 'builds the agent with the VPN in it', on: /build-agent-unix\.sh\b[^\n]*--vpn-preview/ },
  { what: 'puts the VPN helper in the packages', on: /\bVPN_HELPER\b\s*[:=](?![ \t]*(?:''|"")?[ \t]*$)/m },
  { what: 'builds the page with the VPN section', on: /\bCITADEL_VPN\b\s*[:=]\s*["']?1/ },
];
const PUBLISHES = /\bgh release\b|softprops\/action-gh-release|\bwrangler\b|\bcontents:\s*write\b|\bpackages:\s*write\b|uses:\s*\.\/\.github\/actions\/build-agent\b/;

/** `files`: [{ file, text }]. One finding per switch on outside the preview, and per way the preview could publish. */
export function vpnReleaseFindings(files) {
  const preview = files.find(({ file }) => file === PREVIEW);
  if (!preview) return [`${PREVIEW} is not there: this check would hold nothing`];
  const bare = (text) => text.replace(/^\s*#.*$/gm, '').replace(/\\\n\s*/g, ' ');
  const findings = SWITCHES.filter(({ on }) => !on.test(bare(preview.text)))
    .map(({ what }) => `nothing in ${PREVIEW} ${what}: this check no longer knows how that is switched on`);
  for (const { file, text } of files) {
    if (file === PREVIEW) continue;
    for (const { what, on } of SWITCHES) if (on.test(bare(text))) findings.push(`${file} ${what}; only ${PREVIEW} may until the VPN is released`);
  }
  const publishes = PUBLISHES.exec(bare(preview.text));
  if (publishes) findings.push(`${PREVIEW} can publish (${publishes[0]}): it hands over workflow artefacts and nothing else`);
  return findings;
}
