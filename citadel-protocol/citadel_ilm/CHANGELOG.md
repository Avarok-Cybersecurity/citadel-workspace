# Changelog

## Unreleased

### Changed

- **Moved into the Citadel SDK workspace** as `citadel_ilm`. It was its own repository,
  [Avarok-Cybersecurity/intersession-layer-messaging](https://github.com/Avarok-Cybersecurity/intersession-layer-messaging);
  its source here continues that repository's `60b7f44ee1fe12e69cc9ecfd2971e92d46489fe5`
  (`intersession-layer-messaging@60b7f44e`, tree `58e11db0199439658fb04bd61448886f58607f43`), with the
  changes made since in citadel-workspace. The library is still named `intersession_layer_messaging`,
  and its behaviour and API are unchanged.
- **Relicensed from Apache-2.0 to MIT OR Apache-2.0**, as the rest of the SDK, by its sole author.
- `citadel_io` and `citadel_logging` are the SDK workspace's own crates, not crates.io versions.
