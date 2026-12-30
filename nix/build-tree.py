"""The tree that ninja builds the engine in: Chromium's source with a layer of our files over it.

TREE outlives the build when the builder keeps it. Else it starts empty, and the
same commands make it from nothing.

- `begin TREE SOURCE`: prints `ready` when TREE has the source that SOURCE
  names, and leaves it as it is. Else it empties TREE and prints `empty`.
- `end TREE SOURCE`: the caller put that source in `src/`.
- `base TREE LAYER`: copies each path on stdin, as the source has it, into LAYER.
  Skips what LAYER has and what the source lacks.
- `apply TREE LAYER`: TREE is the source with the files of LAYER over it. A file
  that is the same as before keeps its time, so ninja skips what uses it.

In TREE:

- `src/`: the source under the last layer, with ninja's `out/` in it. A file of
  the source has the time 1, older than all that is built.
- `original/`: the source's version of each file that the layer replaced.
- `layer.json`: each path of the layer, and whether the source has it.
- `source`: the SOURCE that `src/` has. Written last.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import stat
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path


SOURCE_TIME = 1


def begin(tree: Path, source: str) -> str:
    marker = tree / "source"
    if marker.exists() and marker.read_text() == source:
        return "ready"
    tree.mkdir(parents=True, exist_ok=True)
    # First: a tree half removed must not count as one that is ready.
    marker.unlink(missing_ok=True)
    for old in tree.iterdir():
        if old.is_dir() and not old.is_symlink():
            shutil.rmtree(old)
        else:
            old.unlink()
    return "empty"


def age(top: Path, whole: bool) -> None:
    """The source's time on each file and link of *top*, or on all below it."""
    for root, directories, files in os.walk(top):
        links = [name for name in directories if os.path.islink(os.path.join(root, name))]
        for name in files + links:
            os.utime(os.path.join(root, name), (SOURCE_TIME, SOURCE_TIME), follow_symlinks=False)
        if not whole:
            return


def end(tree: Path, source: str, workers: int | None) -> None:
    src = tree / "src"
    first = [p for p in src.iterdir() if p.is_dir() and not p.is_symlink()]
    second = [p for top in first for p in top.iterdir() if p.is_dir() and not p.is_symlink()]
    with ProcessPoolExecutor(workers) as pool:
        jobs = [pool.submit(age, top, False) for top in [src, *first]]
        jobs += [pool.submit(age, top, True) for top in second]
        for job in jobs:
            job.result()
    (tree / "source").write_text(source)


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
    for name in "begin", "end":
        command = commands.add_parser(name)
        command.add_argument("tree", type=Path)
        command.add_argument("source")
    commands.choices["end"].add_argument("--workers", type=int)
    for name in "base", "apply":
        command = commands.add_parser(name)
        command.add_argument("tree", type=Path)
        command.add_argument("layer", type=Path)
    args = parser.parse_args()
    match args.command:
        case "begin":
            print(begin(args.tree, args.source))
        case "end":
            end(args.tree, args.source, args.workers)
        case "base":
            base(args.tree, args.layer, sys.stdin.read().splitlines())
        case "apply":
            apply(args.tree, args.layer)


if __name__ == "__main__":
    main()
