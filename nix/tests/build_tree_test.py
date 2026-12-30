"""Tests of build-tree.py.

    python3 -m unittest discover --start-directory nix/tests --pattern '*_test.py'
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

NIX = Path(__file__).resolve().parent.parent
SOURCE = "/nix/store/0123456789abcdfghijklmnpqrsvwxyz-chromium-prepare.sh"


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
        write(self.source, {"a.cc": "a", "dir/b.cc": "b", "tool": "#!/bin/sh\n", "deep/er/est/d.cc": "d"})
        (self.source / "tool").chmod(0o755)
        (self.source / "link").symlink_to("dir/b.cc")
        (self.source / "empty").mkdir()

    def begin(self, source: str = SOURCE) -> str:
        return run("build-tree.py", "begin", self.tree, source).strip()

    def fill(self, source: str = SOURCE) -> None:
        shutil.copytree(self.source, self.tree / "src", symlinks=True)
        run("build-tree.py", "end", self.tree, source, "--workers", "2")

    def layer(self, name: str, files: dict[str, str]) -> Path:
        overlay = self.dir / name
        overlay.mkdir()
        write(overlay, files)
        run("build-tree.py", "apply", self.tree, overlay)
        return overlay

    def mtime(self, name: str) -> int:
        return (self.tree / "src" / name).lstat().st_mtime_ns


class Source(BuildTree):
    def test_a_new_tree_is_empty_until_the_source_is_in(self) -> None:
        self.assertEqual(self.begin(), "empty")
        self.fill()
        self.assertEqual(self.begin(), "ready")
        self.assertEqual(read(self.tree / "src"), read(self.source))

    def test_each_file_and_link_is_older_than_all_builds(self) -> None:
        self.begin()
        self.fill()
        for name in read(self.source):
            self.assertEqual(self.mtime(name), 10**9, name)

    def test_a_tree_that_has_the_source_is_left_alone(self) -> None:
        self.begin()
        self.fill()
        write(self.tree / "src", {"out/Release/a.o": "object"})
        self.assertEqual(self.begin(), "ready")
        self.assertEqual((self.tree / "src/out/Release/a.o").read_text(), "object")

    def test_a_tree_with_half_a_source_or_another_one_starts_again(self) -> None:
        write(self.tree / "src", {"half.cc": "half"})
        self.assertEqual(self.begin(), "empty")
        self.assertEqual(list(self.tree.iterdir()), [])
        self.fill()
        self.assertEqual(self.begin(SOURCE.replace("0123", "3210")), "empty")
        self.assertEqual(list(self.tree.iterdir()), [])


class Layer(BuildTree):
    def setUp(self) -> None:
        super().setUp()
        self.begin()
        self.fill()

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
