"""Make CACHE a copy of FRESH that ninja can build incrementally.

FRESH is the source tree a build just unpacked, patched and configured.
CACHE is the same tree as the last build left it, with its build directory.

- A file unchanged since the unpack (mtime at most --pristine-before's) is
  store content. In CACHE it has mtime 1, older than anything built.
- Any other file is compared by content. Equal: the CACHE copy keeps its
  mtime, so ninja skips what depends on it. Different: the CACHE copy gets
  the time now, so ninja rebuilds what depends on it.
- A file missing from FRESH is deleted from CACHE.

A pristine file whose size matches a CACHE file of mtime 1 counts as
unchanged without reading either. That is sound only while every build of
one CACHE unpacks the same store sources; the cache key names them
(`nix/native.nix`).

An --overlay tree lies over FRESH, and its entries win. The engine's edit
build passes the prepared pin as FRESH (a store path, every mtime 1) and
the patch series' files as the overlay, so a series file that comes out the
same keeps its CACHE mtime.

Top-level names given with --keep (the build directory) are skipped on both
sides. Prints one JSON line of counts on stdout.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import stat
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Final

PRISTINE_MTIME: Final = 1
SPLIT_DEPTH: Final = 3
"""Directories this deep sync in worker processes; shallower ones in the main process."""


@dataclass(slots=True)
class Counts:
    unchanged: int = 0
    compared_equal: int = 0
    changed: int = 0
    added: int = 0
    deleted: int = 0

    def add(self, other: Counts) -> None:
        self.unchanged += other.unchanged
        self.compared_equal += other.compared_equal
        self.changed += other.changed
        self.added += other.added
        self.deleted += other.deleted


@dataclass(frozen=True, slots=True)
class Rules:
    pristine_before_ns: int
    keep: frozenset[str]


def _digest(path: str) -> bytes:
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "blake2b").digest()


def _remove(path: str, st: os.stat_result) -> None:
    if stat.S_ISDIR(st.st_mode):
        shutil.rmtree(path)
    else:
        os.unlink(path)


def _copy(src: str, dst: str, mode: int, mtime: int | None) -> None:
    """A new file at *dst*: *mtime* in seconds, or the time now."""
    shutil.copyfile(src, dst)
    os.chmod(dst, mode)
    if mtime is not None:
        os.utime(dst, (mtime, mtime))


def _sync_file(
    src: str, dst: str, src_st: os.stat_result, dst_st: os.stat_result | None, rules: Rules, counts: Counts
) -> None:
    pristine = src_st.st_mtime_ns <= rules.pristine_before_ns
    mode = src_st.st_mode & 0o777
    if dst_st is not None and stat.S_ISREG(dst_st.st_mode):
        same_size = src_st.st_size == dst_st.st_size
        if pristine and same_size and dst_st.st_mtime == PRISTINE_MTIME:
            if dst_st.st_mode & 0o777 != mode:
                os.chmod(dst, mode)
            counts.unchanged += 1
            return
        if same_size and _digest(src) == _digest(dst):
            if dst_st.st_mode & 0o777 != mode:
                os.chmod(dst, mode)
            counts.compared_equal += 1
            return
        os.unlink(dst)
        _copy(src, dst, mode, None)
        counts.changed += 1
        return
    if dst_st is not None:
        _remove(dst, dst_st)
    _copy(src, dst, mode, PRISTINE_MTIME if pristine else None)
    counts.added += 1


def _entries(path: str, skip: frozenset[str]) -> dict[str, os.stat_result]:
    with os.scandir(path) as it:
        return {e.name: e.stat(follow_symlinks=False) for e in it if e.name not in skip}


Layers = tuple[str, ...]
"""Source directories of one path, base first: a later one wins."""


def _layered_entries(layers: Layers, skip: frozenset[str]) -> dict[str, tuple[Layers, os.stat_result]]:
    """Each name's winning entry, and for a directory the layers that hold it as one."""
    merged: dict[str, tuple[Layers, os.stat_result]] = {}
    for layer in layers:
        if not os.path.isdir(layer):
            continue
        for name, st in _entries(layer, skip).items():
            path = os.path.join(layer, name)
            below = merged.get(name)
            if stat.S_ISDIR(st.st_mode) and below is not None and stat.S_ISDIR(below[1].st_mode):
                merged[name] = ((*below[0], path), st)
            else:
                merged[name] = ((path,), st)
    return merged


def sync_dir(fresh: Layers, cache: str, rules: Rules, skip: frozenset[str], recurse: bool) -> tuple[Counts, list[str]]:
    """Sync one directory. Returns the counts and, unless *recurse*, the names of the subdirectories left."""
    counts = Counts()
    pending: list[str] = []
    src_entries = _layered_entries(fresh, skip)
    dst_entries = _entries(cache, skip)
    for name, st in dst_entries.items():
        if name not in src_entries:
            _remove(os.path.join(cache, name), st)
            counts.deleted += 1
    for name, (srcs, src_st) in src_entries.items():
        src = srcs[-1]
        dst = os.path.join(cache, name)
        dst_st = dst_entries.get(name)
        if stat.S_ISDIR(src_st.st_mode):
            if dst_st is not None and not stat.S_ISDIR(dst_st.st_mode):
                _remove(dst, dst_st)
                dst_st = None
            if dst_st is None:
                os.mkdir(dst)
                counts.added += 1
            os.chmod(dst, src_st.st_mode & 0o777 | 0o700)
            if recurse:
                sub, _ = sync_dir(srcs, dst, rules, frozenset(), recurse=True)
                counts.add(sub)
            else:
                pending.append(name)
        elif stat.S_ISLNK(src_st.st_mode):
            target = os.readlink(src)
            if dst_st is not None and stat.S_ISLNK(dst_st.st_mode) and os.readlink(dst) == target:
                counts.unchanged += 1
                continue
            if dst_st is not None:
                _remove(dst, dst_st)
                counts.changed += 1
            else:
                counts.added += 1
            os.symlink(target, dst)
        elif stat.S_ISREG(src_st.st_mode):
            _sync_file(src, dst, src_st, dst_st, rules, counts)
        else:
            raise ValueError(f"{src} is neither a file, a directory nor a symlink")
    return counts, pending


def _sync_subtree(fresh: Layers, cache: str, rules: Rules) -> Counts:
    counts, _ = sync_dir(fresh, cache, rules, frozenset(), recurse=True)
    return counts


def sync(fresh: list[Path], cache: Path, rules: Rules, workers: int) -> Counts:
    """Sync CACHE to the union of the *fresh* layers, a later layer winning."""
    cache.mkdir(parents=True, exist_ok=True)
    total = Counts()

    def at(rel: str) -> Layers:
        return tuple(os.path.join(layer, rel) for layer in fresh)

    level: list[str] = [""]
    for depth in range(SPLIT_DEPTH):
        nxt: list[str] = []
        for rel in level:
            skip = rules.keep if depth == 0 else frozenset()
            counts, pending = sync_dir(at(rel), os.path.join(cache, rel), rules, skip, recurse=False)
            total.add(counts)
            nxt.extend(os.path.join(rel, name) for name in pending)
        level = nxt
    with ProcessPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(_sync_subtree, at(rel), os.path.join(cache, rel), rules) for rel in level]
        for future in futures:
            total.add(future.result())
    return total


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("fresh", type=Path)
    parser.add_argument("cache", type=Path)
    parser.add_argument(
        "--pristine-before", type=Path, required=True, help="a file touched when the unpack ended"
    )
    parser.add_argument("--keep", action="append", default=[], help="a top-level name to skip on both sides")
    parser.add_argument(
        "--overlay", type=Path, action="append", default=[], help="a tree over FRESH whose files win; repeatable"
    )
    parser.add_argument("--workers", type=int, default=os.cpu_count() or 1)
    args = parser.parse_args()
    if not args.fresh.is_dir():
        sys.exit(f"sync-build-tree: {args.fresh} is not a directory")
    rules = Rules(args.pristine_before.stat().st_mtime_ns, frozenset(args.keep))
    counts = sync([args.fresh, *args.overlay], args.cache, rules, args.workers)
    print(json.dumps(asdict(counts)))


if __name__ == "__main__":
    main()
