"""Compare TREE with BASE under OVERLAY: the engine's tree against its prepared layers.

Compares each path's type, a file's content and executable bit, and a link's
target. Write bits are not compared: the store drops them. Prints one JSON
line with the counts and the first differences, and exits 1 on any.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import stat
import sys
from pathlib import Path
from typing import Final

SHOWN: Final = 50


def _walk(root: str) -> dict[str, os.stat_result]:
    found: dict[str, os.stat_result] = {}
    for top, dirs, files in os.walk(root):
        for name in dirs + files:
            path = os.path.join(top, name)
            found[os.path.relpath(path, root)] = os.lstat(path)
    return found


def _digest(path: str) -> bytes:
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "blake2b").digest()


def _kind(st: os.stat_result) -> str:
    if stat.S_ISDIR(st.st_mode):
        return "dir"
    if stat.S_ISLNK(st.st_mode):
        return "link"
    return "file"


def difference(a: str, a_st: os.stat_result, b: str, b_st: os.stat_result) -> str | None:
    """Why the two paths differ, or None."""
    if _kind(a_st) != _kind(b_st):
        return f"{_kind(a_st)} against {_kind(b_st)}"
    if stat.S_ISLNK(a_st.st_mode):
        return None if os.readlink(a) == os.readlink(b) else "link target"
    if stat.S_ISREG(a_st.st_mode):
        if bool(a_st.st_mode & 0o100) != bool(b_st.st_mode & 0o100):
            return "executable bit"
        if a_st.st_size != b_st.st_size or _digest(a) != _digest(b):
            return "content"
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("tree", type=Path)
    parser.add_argument("base", type=Path)
    parser.add_argument("overlay", type=Path)
    parser.add_argument(
        "--ignore-suffix",
        action="append",
        default=[],
        help="count paths that end so apart, and compare none of them (repeatable)",
    )
    args = parser.parse_args()
    suffixes = tuple(args.ignore_suffix)
    tree = _walk(str(args.tree))
    layered = {rel: (str(args.base / rel), st) for rel, st in _walk(str(args.base)).items()}
    for rel, st in _walk(str(args.overlay)).items():
        below = layered.get(rel)
        if below is not None and not (stat.S_ISDIR(st.st_mode) and stat.S_ISDIR(below[1].st_mode)):
            prefix = rel + os.sep
            for gone in [r for r in layered if r.startswith(prefix)]:
                del layered[gone]
        layered[rel] = (str(args.overlay / rel), st)
    differences: list[str] = []
    ignored = 0
    for rel in sorted(tree.keys() | layered.keys()):
        if suffixes and rel.endswith(suffixes):
            ignored += 1
        elif rel not in layered:
            differences.append(f"{rel}: only in the tree")
        elif rel not in tree:
            differences.append(f"{rel}: only in the layers")
        else:
            why = difference(str(args.tree / rel), tree[rel], *layered[rel])
            if why is not None:
                differences.append(f"{rel}: {why}")
    print(
        json.dumps(
            {"paths": len(tree), "ignored": ignored, "differences": len(differences), "first": differences[:SHOWN]}
        )
    )
    if differences:
        sys.exit(1)


if __name__ == "__main__":
    main()
