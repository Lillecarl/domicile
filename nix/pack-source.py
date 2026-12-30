"""Write the source tree SOURCE into the new directory PACKED, compressed in parts.

- `NNNN.tar.zst`: files and links, in the order of their paths. Many parts, so
  many cores can unpack them.
- `directories`: every directory, one on a line.
- `references`: every store path that a file or a link names, one on a line. Nix
  finds what an output refers to by reading it, and cannot read compressed text.

The same tree gives the same bytes, whatever the number of workers and the times
of the files. `build-tree.py unpack` reads it.
"""

from __future__ import annotations

import argparse
import io
import os
import re
import stat
import tarfile
from collections.abc import Iterator
from compression import zstd
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path
from typing import Final

LEVEL: Final = 3
PART_FILES: Final = 8000
STORE_PATH: Final = re.compile(rb"/nix/store/[0-9a-z]{32}-[0-9A-Za-z+._?=-]+")


def scan(root: str) -> tuple[list[str], list[tuple[str, int]]]:
    """Every directory, and every other path with its size. Relative to *root* and sorted."""
    directories: list[str] = []
    files: list[tuple[str, int]] = []
    pending = [""]
    while pending:
        parent = pending.pop()
        with os.scandir(os.path.join(root, parent)) as entries:
            for entry in entries:
                name = os.path.join(parent, entry.name)
                if "\n" in name:
                    raise ValueError(f"a newline in the name {name!r}")
                if entry.is_dir(follow_symlinks=False):
                    directories.append(name)
                    pending.append(name)
                else:
                    files.append((name, entry.stat(follow_symlinks=False).st_size))
    return sorted(directories), sorted(files)


def split(files: list[tuple[str, int]], part_bytes: int) -> Iterator[list[str]]:
    part: list[str] = []
    size = 0
    for name, file_size in files:
        if part and (size + file_size > part_bytes or len(part) == PART_FILES):
            yield part
            part, size = [], 0
        part.append(name)
        size += file_size
    if part:
        yield part


def pack(root: str, packed: str, numbered: tuple[int, list[str]]) -> set[bytes]:
    """Write one part. Returns the store paths in it."""
    number, names = numbered
    found: set[bytes] = set()
    with (
        zstd.open(os.path.join(packed, f"{number:04}.tar.zst"), "wb", level=LEVEL) as out,
        tarfile.open(fileobj=out, mode="w|", format=tarfile.GNU_FORMAT) as tar,
    ):
        for name in names:
            path = os.path.join(root, name)
            status = os.lstat(path)
            entry = tarfile.TarInfo(name)
            entry.mtime = 1
            if stat.S_ISLNK(status.st_mode):
                entry.type = tarfile.SYMTYPE
                entry.linkname = os.readlink(path)
                found.update(STORE_PATH.findall(os.fsencode(entry.linkname)))
                tar.addfile(entry)
            elif stat.S_ISREG(status.st_mode):
                content = Path(path).read_bytes()
                entry.size = len(content)
                entry.mode = 0o755 if status.st_mode & stat.S_IXUSR else 0o644
                found.update(STORE_PATH.findall(content))
                tar.addfile(entry, io.BytesIO(content))
            else:
                raise ValueError(f"{path} is neither a file, a directory nor a link")
    return found


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("source", type=Path)
    parser.add_argument("packed", type=Path)
    parser.add_argument("--part-bytes", type=int, default=64 * 1024 * 1024)
    parser.add_argument("--workers", type=int, default=os.cpu_count())
    args = parser.parse_args()
    args.packed.mkdir()
    directories, files = scan(str(args.source))
    (args.packed / "directories").write_text("".join(f"{name}\n" for name in directories))
    with ProcessPoolExecutor(args.workers) as pool:
        parts = enumerate(split(files, args.part_bytes))
        found = set[bytes]().union(*pool.map(partial(pack, str(args.source), str(args.packed)), parts))
    (args.packed / "references").write_bytes(b"".join(path + b"\n" for path in sorted(found)))


if __name__ == "__main__":
    main()
