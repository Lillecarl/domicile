"""sync-build-tree.py with a base tree and an overlay, as the engine's edit build runs it."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(os.environ.get("SYNC_BUILD_TREE", Path(__file__).parent.parent / "sync-build-tree.py"))
BUILT = 1_000_000_000
"""An mtime from an earlier build: newer than a pristine file, older than now."""


def write(path: Path, text: str, mtime: int | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    if mtime is not None:
        os.utime(path, (mtime, mtime))


class LayeredSync(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.base = self.root / "base"
        self.overlay = self.root / "overlay"
        self.cache = self.root / "cache"
        self.marker = self.root / "marker"
        write(self.base / "a" / "pin.cc", "pin\n", 1)
        write(self.base / "a" / "series.cc", "pin series\n", 1)
        write(self.base / "b" / "dropped.cc", "pin dropped\n", 1)
        write(self.marker, "", 2)

    def sync(self) -> dict[str, int]:
        done = subprocess.run(
            [sys.executable, SCRIPT, self.base, self.cache, "--overlay", self.overlay,
             "--pristine-before", self.marker, "--workers", "2"],
            check=True, capture_output=True, text=True,
        )
        return json.loads(done.stdout)

    def test_an_overlay_file_wins_over_the_base(self) -> None:
        write(self.overlay / "a" / "series.cc", "patched\n")
        self.sync()
        self.assertEqual((self.cache / "a" / "series.cc").read_text(), "patched\n")
        self.assertEqual((self.cache / "a" / "pin.cc").read_text(), "pin\n")

    def test_an_unchanged_overlay_file_keeps_its_mtime(self) -> None:
        write(self.overlay / "a" / "series.cc", "patched\n")
        self.sync()
        os.utime(self.cache / "a" / "series.cc", (BUILT, BUILT))
        write(self.overlay / "a" / "series.cc", "patched\n")
        counts = self.sync()
        self.assertEqual((self.cache / "a" / "series.cc").stat().st_mtime, BUILT)
        self.assertEqual(counts["changed"], 0)

    def test_a_file_the_overlay_drops_returns_to_the_base(self) -> None:
        write(self.overlay / "b" / "dropped.cc", "patched\n")
        self.sync()
        (self.overlay / "b" / "dropped.cc").unlink()
        counts = self.sync()
        self.assertEqual((self.cache / "b" / "dropped.cc").read_text(), "pin dropped\n")
        self.assertEqual(counts["changed"], 1)

    def test_a_file_only_in_the_overlay_is_added(self) -> None:
        write(self.overlay / "a" / "new" / "domicile.cc", "new\n")
        self.sync()
        self.assertEqual((self.cache / "a" / "new" / "domicile.cc").read_text(), "new\n")
        self.assertEqual((self.cache / "a" / "pin.cc").read_text(), "pin\n")

    def test_base_files_stay_unread(self) -> None:
        write(self.overlay / "a" / "series.cc", "patched\n")
        self.sync()
        counts = self.sync()
        self.assertEqual(counts["unchanged"], 2)
        self.assertEqual(counts["compared_equal"], 1)


if __name__ == "__main__":
    unittest.main()
