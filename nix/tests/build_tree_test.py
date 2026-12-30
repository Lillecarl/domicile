"""Tests of pack-source.py and build-tree.py.

    python3 -m unittest discover --start-directory nix/tests --pattern '*_test.py'
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

NIX = Path(__file__).resolve().parent.parent
STORE_PATH = "/nix/store/0123456789abcdfghijklmnpqrsvwxyz-tool-1.0"


def run(script: str, *args: str | Path, stdin: str = "") -> str:
    done = subprocess.run(
        [sys.executable, NIX / script, *map(str, args)], input=stdin, capture_output=True, text=True, check=False
    )
    if done.returncode != 0:
        raise AssertionError(done.stderr)
    return done.stdout


def write(root: Path, files: dict[str, str]) -> None:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)


def read(root: Path) -> dict[str, str]:
    return {
        str(p.relative_to(root)): f"-> {os.readlink(p)}" if p.is_symlink() else p.read_text()
        for p in root.rglob("*")
        if p.is_symlink() or p.is_file()
    }


class BuildTree(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.dir = Path(temporary.name)
        self.source = self.dir / "source"
        self.tree = self.dir / "tree"
        write(self.source, {"a.cc": "a", "dir/b.cc": "b", "tool": f"#!{STORE_PATH}/bin/sh\n"})
        (self.source / "tool").chmod(0o755)
        (self.source / "link").symlink_to("dir/b.cc")
        (self.source / "empty").mkdir()

    def pack(self, name: str = "packed", **options: str) -> Path:
        flags = [word for key, value in options.items() for word in (f"--{key.replace('_', '-')}", value)]
        run("pack-source.py", self.source, self.dir / name, *flags)
        return self.dir / name

    def layer(self, name: str, files: dict[str, str]) -> Path:
        overlay = self.dir / name
        overlay.mkdir()
        write(overlay, files)
        run("build-tree.py", "apply", self.tree, overlay)
        return overlay

    def mtime(self, name: str) -> int:
        return (self.tree / "src" / name).lstat().st_mtime_ns


class Pack(BuildTree):
    def test_the_same_tree_gives_the_same_bytes(self) -> None:
        first = self.pack("first", workers="1")
        os.utime(self.source / "a.cc", (5, 5))
        second = self.pack("second", workers="4")
        self.assertEqual(
            {p.name: p.read_bytes() for p in first.iterdir()}, {p.name: p.read_bytes() for p in second.iterdir()}
        )

    def test_store_paths_in_files_and_links_stay_readable(self) -> None:
        other = STORE_PATH.replace("tool", "linked")
        (self.source / "store-link").symlink_to(f"{other}/bin/x")
        self.assertEqual((self.pack() / "references").read_text().split(), [other, STORE_PATH])

    def test_a_small_part_size_makes_more_parts(self) -> None:
        self.assertGreater(len(list(self.pack("small", part_bytes="1").glob("*.tar.zst"))), 2)


class Unpack(BuildTree):
    def test_the_tree_is_the_source_and_older_than_all_builds(self) -> None:
        run("build-tree.py", "unpack", self.tree, self.pack(part_bytes="1"))
        self.assertEqual(read(self.tree / "src"), read(self.source))
        self.assertTrue((self.tree / "src/empty").is_dir())
        self.assertTrue(os.access(self.tree / "src/tool", os.X_OK))
        self.assertFalse(os.access(self.tree / "src/a.cc", os.X_OK))
        self.assertEqual(self.mtime("a.cc"), 10**9)

    def test_a_tree_that_has_the_source_is_left_alone(self) -> None:
        packed = self.pack()
        run("build-tree.py", "unpack", self.tree, packed)
        write(self.tree / "src", {"out/Release/a.o": "object"})
        for part in packed.glob("*.tar.zst"):
            part.unlink()
        run("build-tree.py", "unpack", self.tree, packed)
        self.assertEqual((self.tree / "src/out/Release/a.o").read_text(), "object")

    def test_a_tree_with_half_a_source_starts_again(self) -> None:
        write(self.tree / "src", {"half.cc": "half"})
        run("build-tree.py", "unpack", self.tree, self.pack())
        self.assertEqual(read(self.tree / "src"), read(self.source))


class Layer(BuildTree):
    def setUp(self) -> None:
        super().setUp()
        run("build-tree.py", "unpack", self.tree, self.pack())

    def test_a_layer_replaces_and_adds(self) -> None:
        self.layer("one", {"a.cc": "ours", "new/c.cc": "c"})
        self.assertEqual(read(self.tree / "src"), read(self.source) | {"a.cc": "ours", "new/c.cc": "c"})
        self.assertGreater(self.mtime("a.cc"), 10**9)

    def test_a_file_that_stays_the_same_keeps_its_time(self) -> None:
        self.layer("one", {"a.cc": "ours", "new/c.cc": "c"})
        before = self.mtime("a.cc"), self.mtime("new/c.cc")
        self.layer("two", {"a.cc": "ours", "new/c.cc": "changed"})
        self.assertEqual(self.mtime("a.cc"), before[0])
        self.assertGreater(self.mtime("new/c.cc"), before[1])

    def test_what_a_layer_no_longer_has_goes_back(self) -> None:
        self.layer("one", {"a.cc": "ours", "new/c.cc": "c"})
        self.layer("two", {})
        self.assertEqual(read(self.tree / "src"), read(self.source))
        self.assertGreater(self.mtime("a.cc"), 10**9, "ninja builds what used our version again")

    def test_an_executable_bit_and_a_link_count_as_content(self) -> None:
        overlay = self.dir / "one"
        write(overlay, {"a.cc": "a"})
        (overlay / "a.cc").chmod(0o755)
        (overlay / "link").symlink_to("a.cc")
        run("build-tree.py", "apply", self.tree, overlay)
        self.assertTrue(os.access(self.tree / "src/a.cc", os.X_OK))
        self.assertEqual(os.readlink(self.tree / "src/link"), "a.cc")

    def test_the_base_of_a_file_is_the_source_s_also_under_a_layer(self) -> None:
        self.layer("one", {"a.cc": "ours", "new/c.cc": "c"})
        patched = self.dir / "patched"
        write(patched, {"dir/b.cc": "already there"})
        run("build-tree.py", "base", self.tree, patched, stdin="a.cc\nnew/c.cc\ndir/b.cc\nlink\nabsent\n")
        self.assertEqual(read(patched), {"a.cc": "a", "dir/b.cc": "already there", "link": "-> dir/b.cc"})

    def test_a_layer_that_stopped_halfway_still_knows_the_base(self) -> None:
        self.layer("one", {"a.cc": "ours"})
        (self.tree / "src/a.cc").write_text("half")
        self.layer("two", {})
        self.assertEqual(read(self.tree / "src"), read(self.source))


if __name__ == "__main__":
    unittest.main()
