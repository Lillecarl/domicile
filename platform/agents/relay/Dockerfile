# The relay's image for fly.io; built from the repository's root, which
# holds the Cargo workspace. See fly.toml.
# The newest Rust 1.x, which meets the workspace's `rust-version` as it moves.
# Each image is pinned by its digest, which Renovate moves with its tag: a
# re-pushed tag must not reach production unseen.
FROM rust:1-slim-bookworm@sha256:e7e97f5b70b6b2ddad4aa07a235d2cf56863618ea254483aebf9e93fbac6f3bc AS build
WORKDIR /src
COPY . .
RUN cargo build --release --locked -p domicile-relay

FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
COPY --from=build /src/target/release/domicile-relay /usr/local/bin/domicile-relay
ENTRYPOINT ["domicile-relay"]
CMD ["--zone", "mcp.domicile-desktop.com"]
