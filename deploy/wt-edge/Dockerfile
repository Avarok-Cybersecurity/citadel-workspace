# Built from this directory alone (its own Cargo workspace).
FROM rust:1-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends cmake clang && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked --bin citadel-wt-edge

# glibc and libgcc only: the binary links nothing else (rustls, webpki roots compiled in).
# Runs as root: the edge binds UDP 443 itself. A host that maps ports or grants
# CAP_NET_BIND_SERVICE can run it unprivileged.
FROM gcr.io/distroless/cc-debian12
COPY --from=build /src/target/release/citadel-wt-edge /usr/local/bin/citadel-wt-edge
ENTRYPOINT ["/usr/local/bin/citadel-wt-edge"]
