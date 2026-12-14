"""Negative controls for the WebTransport guards: break each guard, run the test that should catch
it, expect red, restore byte-for-byte (verified) with a fresh mtime. Usage: python3 -I run_controls.py"""
import os, shutil, subprocess, sys, filecmp, time, tempfile
# The repository root: this file is in docs/contracts/loopback-wt/controls/.
REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..'))
ROOT = REPO + '/citadel-internal-service'
IO = ROOT + '/citadel-internal-service-connector/src/io_interface/'
BAK = os.path.join(tempfile.gettempdir(), 'loopback-wt-controls', 'bak')
CONTROLS = [
  ('native: any Origin refused', 'handshake_guard.rs', '        if origin.is_some() {\n            return Err(Refusal::OriginOnNativePath);\n        }\n', '', 'native_path'),
  ('native: plain TCP goes to the native arrival', 'websockets.rs', 'return Ok((AgentTransport::Plain(stream), Arrival::Native));', 'return Ok((AgentTransport::Plain(stream), Arrival::Plain));', 'native_path_tests::a_request_carrying_an_origin_is_refused_even_a_listed_one'),
  ('rotation: driver dates the successor at the switch', 'webtransport/certs/driver.rs', 'let next = mint(self.schedule.successor_starts(current.starts_unix))?;', 'let next = mint({ let _ = current; now_unix })?;', 'certs::driver::tests::a_page_nine_days_stale_holds_a_hash_the_agent_serves'),
  ('rotation: schedule future-dates the successor', 'webtransport/certs/schedule.rs', '        current_starts + self.switch_after.as_secs()', '        current_starts + self.switch_after.as_secs() / 4', 'certs::schedule::tests::a_page_nine_days_stale_still_holds_the_served_hash'),
  ('admission: path', 'webtransport/admission.rs', 'if request.path != SESSION_PATH {', 'if false && request.path != SESSION_PATH {', 'webtransport::admission::tests::another_path_is_refused'),
  ('admission: authority', 'webtransport/admission.rs', 'if request.authority != format!("127.0.0.1:{port}") {', 'if false && request.authority != format!("127.0.0.1:{port}") {', 'webtransport::admission::tests::another_authority_is_refused'),
  ('admission: missing origin', 'webtransport/admission.rs', 'let origin = request.origin.ok_or(Refusal::MissingOrigin)?;', 'let origin = request.origin.unwrap_or("https://work.avarok.net");', 'webtransport::admission::tests::a_missing_origin_is_refused_even_under_any'),
  ('admission: null origin', 'webtransport/admission.rs', 'if origin.eq_ignore_ascii_case("null") {', 'if false && origin.eq_ignore_ascii_case("null") {', 'webtransport::admission::tests::a_null_origin_is_refused_even_under_any'),
  ('admission: allowlist', 'webtransport/admission.rs', 'if !origins.permits(Some(origin)) {', 'if false && !origins.permits(Some(origin)) {', 'webtransport::admission::tests::an_unlisted_origin_is_refused_exactly'),
  ('listener: admission wired in', 'webtransport/admission.rs', 'if !origins.permits(Some(origin)) {', 'if false && !origins.permits(Some(origin)) {', 'webtransport::tests::refusals_never_become_connections'),
  ('frame bound (read)', 'webtransport/frame_codec.rs', '''        0 => Err(FrameError::Empty),
        n if n > MAX_FRAME_BYTES => Err(FrameError::TooLarge(n)),
        n => Ok(n),''', '''        0 => Err(FrameError::Empty),
        n => Ok(n),''', 'frame_codec::tests::a_length_over_the_bound_is_refused_before_allocating'),
  ('schedule: switch waits for its day', 'webtransport/certs/schedule.rs', '    if now < switch_at {', '    if false && now < switch_at {', 'schedule::tests::with_both_it_waits_for_day_ten_then_switches'),
  ('store: key file 0600', 'webtransport/certs/store.rs', 'OpenOptionsExt::mode(&mut options, 0o600);', 'OpenOptionsExt::mode(&mut options, 0o644);', 'store::tests::keys_and_link_are_private_to_the_user'),
  ('store: dir 0700', 'webtransport/certs/store.rs', 'restrict(&dir, 0o700)?;', 'restrict(&dir, 0o755)?;', 'store::tests::keys_and_link_are_private_to_the_user'),
  ('bridge: TLS on the shared port goes to the bridge', 'websockets.rs', 'if !LegacyWssBridge::opens_with_tls(&stream).await? {', 'if true || !LegacyWssBridge::opens_with_tls(&stream).await? {', 'legacy_wss_bridge::tests::the_bridge_serves_tls_and_pages_never_reach_the_plain_side'),
  ('handshake: idle session closed', 'webtransport/mod.rs', 'connection.close(0u32.into(), b"no control stream");', 'std::mem::forget(connection.clone()); std::future::pending::<()>().await;', 'webtransport::tests::a_session_that_never_opens_its_control_stream_is_closed'),
  ('const: page script cannot read files', 'webtransport/mod.rs', '    const CALLER_CAN_ALREADY_READ_LOCAL_FILES: bool = false;', '    const CALLER_CAN_ALREADY_READ_LOCAL_FILES: bool = true;', 'webtransport::'),
]
os.makedirs(BAK, exist_ok=True)
env = dict(os.environ, CARGO_BUILD_JOBS='4', CARGO_TARGET_DIR=ROOT + '/target')
only = sys.argv[1:]
results = []
for name, rel, old, new, test in CONTROLS:
    if only and not any(o in name for o in only): continue
    path = IO + rel; bak = BAK + '/' + rel.replace('/', '__')
    shutil.copyfile(path, bak)
    src = open(path).read()
    assert src.count(old) == 1, f'{name}: pattern found {src.count(old)} times'
    open(path, 'w').write(src.replace(old, new))
    assert open(path).read().count(new) >= 1 and open(path).read() != src, f'{name}: control did not apply'
    try:
        # Its own process group, so a timeout ends the test binary too: killing cargo alone left a
        # spinning test orphaned under launchd for 13 hours.
        r = subprocess.Popen(['cargo', 'test', '-p', 'citadel-internal-service-connector', '--features', 'websockets,webtransport', '--lib', test],
                             cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=True)
        try:
            stdout, stderr = r.communicate(timeout=600)
        except subprocess.TimeoutExpired:
            os.killpg(r.pid, 9)
            r.communicate()
            raise
        out = stdout + stderr
        compiled_out = 'error[E' in out or 'evaluation of constant value failed' in out or 'assertion failed' in out and 'const' in out
        red = r.returncode != 0
        ran = 'test result' in out
        import re
        counts = re.findall(r'test result: \w+\. (\d+) passed; (\d+) failed', out)
        if ran and sum(int(p) + int(f) for p, f in counts) == 0:
            results.append((name, False, 'INVALID: filter ran no tests')); print(f'INVALID {name}: filter ran no tests', flush=True); continue
        why = 'compile refused' if (red and not ran) else ('tests failed' if red else 'STILL GREEN')
        results.append((name, red, why))
        print(f"{'RED  ' if red else 'GREEN'} {name}: {why}", flush=True)
    except subprocess.TimeoutExpired:
        # A hang is not a catch: the guard's test must fail, and a loop without end is its own defect.
        results.append((name, False, 'HUNG past 600 s (killed with its process group)'))
        print(f'HUNG  {name}: killed after 600 s', flush=True)
    finally:
        shutil.copyfile(bak, path)
        os.utime(path, None)
        assert filecmp.cmp(bak, path, shallow=False), f'{name}: RESTORE FAILED'
        assert open(path).read() == src
print()
bad = [n for n, red, _ in results if not red]
print(f'{len(results) - len(bad)}/{len(results)} controls went red; restores verified byte-for-byte')
sys.exit(1 if bad else 0)
