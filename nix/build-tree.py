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
from itertools import repeat
from pathlib import Path


SOURCE_TIME = 1
CHUNK = 256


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


def keep_original(tree: Path, name: str) -> bool:
    """Whether the source has *name*, which is then in `original/`."""
    source = tree / "src" / name
    if not exists(source):
        return False
    copy(source, tree / "original" / name)
    return True


def lay(tree: Path, layer: Path, name: str, in_layer: bool, in_source: bool) -> None:
    """Make `src/`'s *name* the layer's, else the source's, else nothing."""
    target = tree / "src" / name
    if in_layer:
        if not exists(target) or content(target) != content(layer / name):
            copy(layer / name, target)
    elif in_source:
        copy(tree / "original" / name, target)
    else:
        target.unlink(missing_ok=True)


def files_of(top: Path) -> set[str]:
    """Each file and link below *top*, relative to it."""
    found: set[str] = set()
    for root, directories, files in os.walk(top):
        links = [name for name in directories if os.path.islink(os.path.join(root, name))]
        found.update(os.path.relpath(os.path.join(root, name), top) for name in files + links)
    return found


def apply(tree: Path, layer: Path, workers: int | None) -> None:
    last = read_layer(tree)
    names = files_of(layer)
    # Node's source alone is 52,000 files: one process takes 12 s to compare them on a rented ARM machine.
    with ProcessPoolExecutor(workers) as pool:
        new = sorted(names - last.keys())
        both = last | dict(zip(new, pool.map(keep_original, repeat(tree), new, chunksize=CHUNK), strict=True))
        # Before src/ changes: a build that stops from here on finds every original.
        write_layer(tree, both)
        paths = sorted(both)
        laid = pool.map(
            lay,
            repeat(tree),
            repeat(layer),
            paths,
            [name in names for name in paths],
            [both[name] for name in paths],
            chunksize=CHUNK,
        )
        for _ in laid:  # raises what a worker raised
            pass
    write_layer(tree, {name: both[name] for name in names})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    for name in "begin", "end":
        command = commands.add_parser(name)
        command.add_argument("tree", type=Path)
        command.add_argument("source")
    for name in "base", "apply":
        command = commands.add_parser(name)
        command.add_argument("tree", type=Path)
        command.add_argument("layer", type=Path)
    for name in "end", "apply":
        commands.choices[name].add_argument("--workers", type=int)
    args = parser.parse_args()
    match args.command:
        case "begin":
            print(begin(args.tree, args.source))
        case "end":
            end(args.tree, args.source, args.workers)
        case "base":
            base(args.tree, args.layer, sys.stdin.read().splitlines())
        case "apply":
            apply(args.tree, args.layer, args.workers)


if __name__ == "__main__":
    main()
