# The lockfile the workspace's Rust builds vendor from.
{
  lockFile = ../../Cargo.lock;
  # The Smithay fork `[patch.crates-io]` in `Cargo.toml` names. Update with
  # its `rev`, and drop with it.
  outputHashes."smithay-0.7.0" = "sha256-QvfEf/HKPVwPa/mwZfx8BRc+6qSAIXzEYKwcYI0miBU=";
}
