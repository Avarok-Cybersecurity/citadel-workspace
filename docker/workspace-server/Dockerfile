# syntax=ghcr.io/avarok-cybersecurity/ci-base/docker/dockerfile:1.7-labs@sha256:b99fecfe00268a8b556fad7d9c37ee25d716ae08a5d7320e6d51c4dd83246894
# =============================================================================
# Workspace Server image.
#
# Stages:
#   builder     - full Rust toolchain; compiles the release binary
#   production  - slim runtime: the ~29 MB binary + its shared libs, nothing else
#   dev         - LAST stage, and therefore the DEFAULT build target
#
# STAGE ORDER IS LOAD-BEARING. `docker build` with no `--target` builds the
# LAST stage, and `docker-compose.yml` (dev / tilt / CI integration tests) does
# NOT pin a target for this service -- unlike `ui`, which pins `target: dev`.
# If `production` were last, every dev and CI build would silently receive a
# toolchain-less image and the `target_cache`-backed rebuild loop would break.
# So `dev` is kept last and is equivalent to the previous single-stage image;
# production opts in explicitly via `target: production`.
#
# Why a slim runtime stage exists at all: the single-stage image was 5.65 GB,
# because it shipped the Rust toolchain, the full source tree and `target/` to
# production. The binary is 29 MB, and `ldd` reports it needs only libssl3 /
# libcrypto3, libzstd1 and libz on top of what the base already carries (libc,
# libgcc, libm). Publishing 5.65 GB to a registry -- and making every developer
# pull it -- is untenable; the slim stage lands at roughly 150 MB instead.
# =============================================================================

# The stage the `dev` image is built on: `builder`, or the integration image's
# `builder-ci-first-party`, which only docker/ci/compose.ci-first-party.yml names
# (scripts/check-ci-first-party-root-stays-in-ci.mjs holds that). `production`
# always copies from `builder`.
ARG KERNEL_BUILDER=builder

# 1.99: the kernel links cdoc-crdt (the Documents relay's CRDT), whose rust-version is 1.99.
FROM ghcr.io/avarok-cybersecurity/ci-base/rust:1.99.0@sha256:81015672d6939b0265f09adf96d5de125482bb1330106076956b0518e74edc90 AS builder-base

WORKDIR /usr/src/app

# Install necessary build dependencies for crates like oqs-sys (which uses bindgen)
RUN apt-get update && \
    apt-get install -y cmake libclang-dev llvm clang net-tools netcat-openbsd curl && \
    rm -rf /var/lib/apt/lists/*

RUN for attempt in 1 2 3; do \
      rustup component add clippy && break; \
      echo "rustup component add failed (attempt $attempt/3); retrying in $((attempt * 10))s"; \
      sleep $((attempt * 10)); \
    done; \
    cargo clippy --version

COPY ./docker/workspace-server/kernel.toml /usr/src/app/kernel.toml
COPY ./docker/workspace-server/documents /usr/src/app/documents
# Use Docker workspace Cargo.toml which excludes tests/common from members
COPY ./docker/workspace-server/Cargo.docker.toml /usr/src/app/Cargo.toml
# The lockfile, or this image is not building what the repository says.
#
# Without it cargo resolves every dependency afresh at image build time, so the same
# commit built twice can produce two different binaries. That happened when the SDK
# was a git dependency: a merge to its repository landed between two CI runs of one
# unchanged branch and turned an integration test red.
COPY ./Cargo.lock /usr/src/app/Cargo.lock
# Copy kernel without tests directory (tests/common has localhost-testing feature)
COPY --exclude=tests ./citadel-workspace-server-kernel /usr/src/app/citadel-workspace-server-kernel
# Replace kernel's Cargo.toml with Docker-specific version (no dev-dependencies)
COPY ./docker/workspace-server/citadel-workspace-server-kernel.Cargo.docker.toml /usr/src/app/citadel-workspace-server-kernel/Cargo.toml
COPY ./citadel-workspace-internal-service /usr/src/app/citadel-workspace-internal-service
# Replace the agent's Cargo.toml with one without dev-dependencies: they name the kernel's
# tests/common, which this image leaves out (see that file's header)
COPY ./docker/workspace-server/citadel-workspace-internal-service.Cargo.docker.toml /usr/src/app/citadel-workspace-internal-service/Cargo.toml
COPY ./citadel-workspace-types /usr/src/app/citadel-workspace-types
# The kernel builds its secure-link targets from the UI's destination list (secure_links/target.rs).
COPY ./citadel-workspaces/src/app-destinations.json ./citadel-workspaces/src/app-route-paths.json /usr/src/app/citadel-workspaces/src/
COPY ./citadel-support-signature /usr/src/app/citadel-support-signature
COPY ./citadel-wake-notice /usr/src/app/citadel-wake-notice
# The agent reads its operator key file through it (src/operator_key.rs); a workspace of its own.
COPY ./tools/release-sign /usr/src/app/tools/release-sign
# A workspace member. Cargo loads EVERY member's manifest before building any
# of them, so omitting a crate this image never builds still fails the build
# with "failed to load manifest for workspace member".
COPY ./citadel-workspace-executor /usr/src/app/citadel-workspace-executor
COPY ./citadel-internal-service /usr/src/app/citadel-internal-service
# Path dependencies in Cargo workspaces of their own: cargo reads each one's root manifest and
# every member's, whichever crates this image compiles.
COPY ./citadel-protocol /usr/src/app/citadel-protocol
COPY ./citadel-docs /usr/src/app/citadel-docs
# Reads a built kernel for the CI first-party root's key (both builder stages below).
COPY ./scripts/ci-first-party-key.sh /usr/src/app/scripts/ci-first-party-key.sh

# Set environment variables for build - skips WASM build in Docker
ENV SKIP_WASM_BUILD=1
ENV DOCKER_CONTAINER=1

# Clippy does NOT run here.
#
# It cost 166 seconds in every image build, and the image is built once per integration-test
# leg -- 55 times per pull request, about 150 runner-minutes -- to duplicate the `clippy` job
# in validate.yml, which lints the same crate with `-D warnings`. This copy ran WITHOUT
# `-D warnings`, so it could not fail the build: pure cost, no signal.

# =============================================================================
# The kernel every shipped and dev image runs. `CITADEL_DEPLOY` is set by the
# builds that publish (publish-images.yml, docker-compose.production.yml): the
# kernel's build.rs then refuses the CI first-party root outright, and the
# binary is checked not to carry its key either way.
# =============================================================================
FROM builder-base AS builder
ARG CITADEL_DEPLOY

# Build release binary to avoid dev-dependency features leaking through. `vpn`: an agent built with
# it needs a server built with it (scripts/check-vpn-builds-agree.mjs); the grep holds that the VPN
# code really is in the binary (citadel_proto's VPN_MARKER; this image has no node for the scan).
RUN cargo build --release --bin citadel-workspace-server-kernel --features citadel-workspace-server-kernel/vpn
RUN ./scripts/ci-first-party-key.sh absent ./target/release/citadel-workspace-server-kernel
RUN grep -qF 'citadel-vpn-surface:compiled-in' ./target/release/citadel-workspace-server-kernel

# Copy binary to /usr/local/bin so it is not shadowed by the target_cache volume
# mount the dev compose file attaches at /usr/src/app/target.
RUN cp ./target/release/citadel-workspace-server-kernel /usr/local/bin/
# Makes the sign-in seed on a data volume's first start, then runs the server (the dev stage's
# CMD). After the build, so editing it does not recompile the server.
COPY --chmod=0755 ./docker/workspace-server/start.sh /usr/local/bin/start-workspace-server

# =============================================================================
# The pull-request integration image's kernel: the first-party apps signed by
# the CI job with the published CI seed (`--ci-key`), embedded, and trusted
# through the `ci-first-party-root` feature. `first-party-signed` is a named
# build context only the CI override supplies; no other build reaches this
# stage, so nothing else resolves it.
# =============================================================================
FROM builder-base AS builder-ci-first-party
COPY --from=first-party-signed . /usr/src/app/first-party-signed
ENV CITADEL_FIRST_PARTY_SIGNED_DIR=/usr/src/app/first-party-signed

RUN cargo build --release --bin citadel-workspace-server-kernel --features citadel-workspace-server-kernel/ci-first-party-root,citadel-workspace-server-kernel/vpn
RUN ./scripts/ci-first-party-key.sh present ./target/release/citadel-workspace-server-kernel
RUN grep -qF 'citadel-vpn-surface:compiled-in' ./target/release/citadel-workspace-server-kernel

RUN cp ./target/release/citadel-workspace-server-kernel /usr/local/bin/
COPY --chmod=0755 ./docker/workspace-server/start.sh /usr/local/bin/start-workspace-server

# =============================================================================
# Production runtime: binary + assets only. No toolchain, no source, no target/.
# Selected explicitly with `target: production`; never the default (see above).
# =============================================================================
FROM ghcr.io/avarok-cybersecurity/ci-base/debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS production

# Runtime dependencies only, derived from `ldd` against the built binary:
#   libssl3t64 - provides BOTH libssl.so.3 and libcrypto.so.3. Named `libssl3t64`, not
#                `libssl3`: on Debian trixie the 64-bit time_t transition renamed the real
#                package, and `libssl3` survives only as a virtual Provides: alias. Installing
#                via the alias works today (verified), but naming the real package is explicit
#                and does not depend on an alias that a future point release may drop.
#   libzstd1 - libzstd.so.1
#   zlib1g   - libz.so.1
# (libc, libm and libgcc_s already ship in the slim base.)
#
# `netcat-openbsd` is NOT optional: the compose healthchecks probe the listener
# with `nc -z 127.0.0.1 12349`. Without it the container would sit permanently
# "unhealthy" and deploy.sh would abort every deploy waiting on a probe that
# can never pass.
#
# `ca-certificates` is required for outbound TLS verification.
#
# `nftables` is what a server that its operator made a VPN exit (kernel.toml's `[vpn_exit]`,
# docs/INSTALL.md) sets its firewall with. Without that section nothing runs it, and the image
# asks for no right and no device either way.
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
        ca-certificates \
        libssl3t64 \
        libzstd1 \
        zlib1g \
        netcat-openbsd \
        nftables && \
    test -x /usr/sbin/nft && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/app

COPY --from=builder /usr/local/bin/citadel-workspace-server-kernel /usr/local/bin/citadel-workspace-server-kernel

# kernel.toml and documents/ are RUNTIME assets, not build inputs: `content_base_dir`
# in kernel.toml points at documents/defaults/root, which the server reads on first
# boot to seed the initial workspace structure. Omitting them would leave the server
# unable to start.
COPY ./docker/workspace-server/kernel.toml /usr/src/app/kernel.toml
COPY ./docker/workspace-server/documents /usr/src/app/documents
# Makes the sign-in seed on a data volume's first start, then runs the server.
COPY --chmod=0755 ./docker/workspace-server/start.sh /usr/local/bin/start-workspace-server

# Data directory for the filesystem backend (a volume is mounted here in production)
RUN mkdir -p /data/server

# Run as non-root. Same uid (1000) as the dev stage so a data volume written by
# one stage stays writable by the other.
RUN useradd -m -u 1000 appuser && \
    chown appuser /usr/local/bin/citadel-workspace-server-kernel && \
    chown appuser /usr/src/app/kernel.toml && \
    chown -R appuser /usr/src/app/documents && \
    chown -R appuser /data/server
USER appuser

EXPOSE 12349

CMD ["/usr/local/bin/start-workspace-server"]

# =============================================================================
# Dev runtime: equivalent to the previous single-stage image. Retains the
# toolchain, source and target/ for the tilt rebuild loop.
#
# MUST REMAIN THE LAST STAGE -- it is the default target for docker-compose.yml,
# which pins no target for this service.
# =============================================================================
FROM ${KERNEL_BUILDER} AS dev

EXPOSE 12349

# Create data directory for persistent storage
RUN mkdir -p /data/server

# Run as non-root user for security hardening
RUN useradd -m -u 1000 appuser
RUN chown appuser /usr/local/bin/citadel-workspace-server-kernel && \
    chown appuser /usr/src/app/kernel.toml && \
    chown -R appuser /usr/src/app/documents && \
    chown -R appuser /data/server
USER appuser

# Run the workspace server from /usr/local/bin (not shadowed by volume mounts), through the
# start script that makes the sign-in seed on first start.
CMD ["/usr/local/bin/start-workspace-server"]
