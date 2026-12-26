# The Windows agent as it ships: the release build with this repository's source-path remapping
# (scripts/lib/remap-paths.mjs), then the shipped-artefact gate on the binary it produced.
# One script for the release leg (.github/actions/build-agent) and the PR job (validate.yml's
# windows-agent), so the PR builds exactly what the release gate will judge.
#
#   pwsh scripts/build-agent-windows.ps1 -Target x86_64-pc-windows-msvc
#
# PowerShell, not bash: vendored OpenSSL runs its Configure with the first perl on PATH, and
# under Git's bash that is Git's cut-down perl, which lacks the modules Configure needs.
param(
  [Parameter(Mandatory = $true)][string]$Target
)
$ErrorActionPreference = 'Stop'

# rustc's flags, then the C and C++ compilers' (aws-lc's __FILE__ strings, which rustc cannot map).
foreach ($mode in @($null, '--cflags', '--cxxflags')) {
  $remap = if ($mode) { node scripts/remap-path-env.mjs $mode $Target } else { node scripts/remap-path-env.mjs --toolchain-dir . $Target }
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  $name, $value = $remap -split '=', 2
  Set-Item -Path "env:$name" -Value $value
}

$features = 'vendored,self-update,native-dialogs'
node scripts/check-agent-has-no-test-features.mjs $Target $features
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
cargo build --release --target $Target -p citadel-workspace-internal-service --bin citadel-workspace-internal-service --features $features
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

node scripts/check-no-home-paths-shipped.mjs "target/$Target/release/citadel-workspace-internal-service.exe"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# The VPN code is in the binary exactly when the build turned `vpn` on (docs/plans/vpn/09-build-flag.md
# section 9.4): citadel_proto's VPN_MARKER is compiled in with the feature and nowhere else.
node citadel-protocol/ci/vpn-build-flag.mjs scan --native --built-with $features "target/$Target/release/citadel-workspace-internal-service.exe"
exit $LASTEXITCODE
