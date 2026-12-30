"""The tree that ninja builds the engine in: a packed source with a layer of our files over it.

TREE outlives the build when the builder keeps it. Else it starts empty, and the
same commands make it from nothing.

- `unpack TREE PACKED`: TREE has the source of PACKED (`pack-source.py`). A TREE
  that has it already is left as it is, so its PACKED is not read.
- `base TREE LAYER`: copies each path on stdin, as the source has it, into LAYER.
  Skips what LAYER has and what the source lacks.
- `apply TREE LAYER`: TREE is the source with the files of LAYER over it. A file
  that is the same as before keeps its time, so ninja skips what uses it.

In TREE:

- `src/`: the source under the last layer, with ninja's `out/` in it. A file of
  the source has the time 1, older than all that is built.
- `original/`: the source's version of each file that the layer replaced.
- `layer.json`: each path of the layer, and whether the source has it.
- `source`: the PACKED that `src/` came from. Written last.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import stat
import sys
import tarfile
from compression import zstd
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path


def unpack_part(target: str, part: Path) -> None:
    with zstd.open(part, "rb") as packed, tarfile.open(fileobj=packed, mode="r|") as tar:
        tar.extractall(target, filter="fully_trusted")


def unpack(tree: Path, packed: Path, workers: int | None) -> None:
    source = tree / "source"
    if source.exists() and source.read_text() == str(packed):
        return
    tree.mkdir(parents=True, exist_ok=True)
    for old in tree.iterdir():
        if old.is_dir():
            shutil.rmtree(old)
        else:
            old.unlink()
    target = tree / "src"
    target.mkdir()
    for name in (packed / "directories").read_text().splitlines():
        (target / name).mkdir()
    with ProcessPoolExecutor(workers) as pool:
        for _ in pool.map(partial(unpack_part, str(target)), sorted(packed.glob("*.tar.zst"))):
            pass
    source.write_text(str(packed))


def read_layer(tree: Path) -> dict[str, bool]:
    """Each path of the last layer, and whether the source has it."""
    layer = tree / "layer.json"
    return json.loads(layer.read_text()) if layer.exists() else {}


def write_layer(tree: Path, layer: dict[str, bool]) -> None:
    new = tree / "layer.json.new"
    new.write_text(json.dumps(layer, sort_keys=True))
    new.replace(tree / "layer.json")


def copy(source: Path, target: Path) -> None:
    """A new file or link at *target*, with the time now and a mode its owner can write."""
    target.parent.mkdir(parents=True, exist_ok=True)
    target.unlink(missing_ok=True)
    if source.is_symlink():
        target.symlink_to(os.readlink(source))
    else:
        shutil.copyfile(source, target)
        target.chmod(0o755 if source.stat().st_mode & stat.S_IXUSR else 0o644)


def content(path: Path) -> tuple[str, bool] | tuple[bytes, bool]:
    if path.is_symlink():
        return os.readlink(path), False
    return path.read_bytes(), bool(path.stat().st_mode & stat.S_IXUSR)


def exists(path: Path) -> bool:
    return path.is_symlink() or path.exists()


def base(tree: Path, layer: Path, names: list[str]) -> None:
    last = read_layer(tree)
    for name in names:
        in_source = last.get(name, exists(tree / "src" / name))
        if in_source and not exists(layer / name):
            copy(tree / ("original" if name in last else "src") / name, layer / name)


def apply(tree: Path, layer: Path) -> None:
    src, original = tree / "src", tree / "original"
    last = read_layer(tree)
    names = {str(p.relative_to(layer)) for p in layer.rglob("*") if p.is_symlink() or p.is_file()}
    both = dict(last)
    for name in sorted(names - last.keys()):
        both[name] = exists(src / name)
        if both[name]:
            copy(src / name, original / name)
    # Before src/ changes: a build that stops from here on finds every original.
    write_layer(tree, both)
    for name, in_source in both.items():
        if name in names:
            if not exists(src / name) or content(src / name) != content(layer / name):
                copy(layer / name, src / name)
        elif in_source:
            copy(original / name, src / name)
        else:
            (src / name).unlink(missing_ok=True)
    write_layer(tree, {name: both[name] for name in names})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    for name, second in ("unpack", "packed"), ("base", "layer"), ("apply", "layer"):
        command = commands.add_parser(name)
        command.add_argument("tree", type=Path)
        command.add_argument(second, type=Path)
    commands.choices["unpack"].add_argument("--workers", type=int)
    args = parser.parse_args()
    match args.command:
        case "unpack":
            unpack(args.tree, args.packed, args.workers)
        case "base":
            base(args.tree, args.layer, sys.stdin.read().splitlines())
        case "apply":
            apply(args.tree, args.layer)


if __name__ == "__main__":
    main()
