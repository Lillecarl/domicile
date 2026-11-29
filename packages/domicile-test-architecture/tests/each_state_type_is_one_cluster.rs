//! Fails when a workspace crate's struct has fields that no method joins,
//! unless `packages/test-architecture/clusters.json` says why it is one type
//! anyway, and when that lists a type that is one group now.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use domicile_test_architecture::splits;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The workspace's members, from the root `Cargo.toml`'s `members`.
fn members(root: &Path) -> Vec<String> {
    let manifest = std::fs::read_to_string(root.join("Cargo.toml")).expect("the root Cargo.toml");
    let listed = manifest
        .split_once("members = [")
        .and_then(|(_, rest)| rest.split_once(']'))
        .map(|(listed, _)| listed)
        .expect("a members list");
    listed
        .lines()
        .filter_map(|line| {
            line.trim()
                .strip_prefix('"')?
                .strip_suffix("\",")
                .map(str::to_string)
        })
        .collect()
}

/// Every `.rs` file under `dir`.
fn sources(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return found;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            found.extend(sources(&path));
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            found.push(path);
        }
    }
    found
}

#[test]
fn each_state_type_is_one_cluster() {
    let root = root();
    let allowed: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(root.join("packages/test-architecture/clusters.json"))
            .expect("clusters.json"),
    )
    .expect("clusters.json is JSON");
    let allowed: BTreeSet<String> = allowed["types"]
        .as_object()
        .expect("clusters.json has types")
        .keys()
        .cloned()
        .collect();
    let members = members(&root);
    assert!(!members.is_empty(), "found no workspace members");
    let mut problems = Vec::new();
    let mut split = BTreeSet::new();
    for member in &members {
        let files: Vec<syn::File> = sources(&root.join(member).join("src"))
            .iter()
            .map(|file| {
                let source = std::fs::read_to_string(file).expect("readable");
                syn::parse_file(&source)
                    .unwrap_or_else(|why| panic!("{} does not parse: {why}", file.display()))
            })
            .collect();
        let crate_name = member.rsplit('/').next().unwrap_or(member);
        for found in splits(&files) {
            let name = format!("{crate_name}::{}", found.name);
            if !allowed.contains(&name) {
                problems.push(format!(
                    "{name}'s fields fall into groups no method joins: give each its own type, \
                     or say why it is one type in clusters.json\n{}",
                    found
                        .groups
                        .iter()
                        .map(|group| format!("  - {}", group.join(" ")))
                        .collect::<Vec<_>>()
                        .join("\n")
                ));
            }
            split.insert(name);
        }
    }
    for name in allowed.difference(&split) {
        problems.push(format!(
            "{name} is one group now: remove it from clusters.json"
        ));
    }
    assert!(problems.is_empty(), "\n{}", problems.join("\n"));
}
