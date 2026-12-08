# Built by fly's remote builder from this directory (`fly deploy --remote-only`), never locally.
FROM rust:1-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends cmake clang && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked --bin citadel-wt-edge

# glibc and libgcc only: the binary links nothing else (rustls, webpki roots compiled in).
# Root inside the machine's own microVM: fly does not rewrite UDP ports, so the socket is 443
# itself, and file capabilities do not survive fly's image-to-rootfs conversion reliably.
FROM gcr.io/distroless/cc-debian12
COPY --from=build /src/target/release/citadel-wt-edge /usr/local/bin/citadel-wt-edge
ENTRYPOINT ["/usr/local/bin/citadel-wt-edge"]
