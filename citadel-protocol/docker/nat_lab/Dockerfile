# The NAT lab's one image: the lab binary (built with `nat-lab`, so it never ships) and the
# tools its routers use. GHCR mirrors only (copy-ci-base-images.yml in the parent).
FROM ghcr.io/avarok-cybersecurity/ci-base/rustlang/rust:nightly-bookworm-slim@sha256:5061cd2cb17a0e8a6fd7589ecec71debaf1e62bf468d4f4dc8899cdadd67c9ad AS build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git pkg-config libssl-dev libclang-dev build-essential cmake && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY . .
# The toolchain rust-toolchain.toml names, not the base image's.
RUN rustup toolchain install
ENV CARGO_NET_RETRY=10 CARGO_HTTP_MULTIPLEXING=false CARGO_NET_GIT_FETCH_WITH_CLI=true
RUN cargo test --locked -p citadel_sdk --example nat_lab --features nat-lab \
 && cargo build --locked -p citadel_sdk --example nat_lab --features nat-lab \
 && cp target/debug/examples/nat_lab /nat_lab

FROM ghcr.io/avarok-cybersecurity/ci-base/rustlang/rust:nightly-bookworm-slim@sha256:5061cd2cb17a0e8a6fd7589ecec71debaf1e62bf468d4f4dc8899cdadd67c9ad
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates iptables iproute2 && rm -rf /var/lib/apt/lists/*
COPY --from=build /nat_lab /usr/local/bin/nat_lab
COPY docker/nat_lab/router.sh docker/nat_lab/behind.sh /usr/local/bin/
