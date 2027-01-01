#! /usr/bin/env nix-shell
#! nix-shell -i python3 -p "python3.withPackages (p: [ p.anyio ])"
"""Write chromium-info.json: the pin's DEPS in the shape nixpkgs' Chromium recipe reads.

    ./lock.py

Resolves DEPS at CHROMIUM_PIN with nixpkgs' own depot_tools.py, keeps every
hash whose url and rev are unchanged, and computes the rest by building the
recipe's own fixed-output derivations, so a hash is the one the build checks.

Google publishes most versions as one file of source, a week late at times.
When CHROMIUM_VERSION has one, the lock names it (`tarball`) and the recipe
unpacks that. Then of DEPS only the revisions count, which the recipe writes
into headers, and the hash of the dictionaries, which the file leaves out.
Without one, each repository of DEPS gets its hash.
"""

from __future__ import annotations

import base64
import json
import re
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

import anyio

HERE = Path(__file__).resolve().parent
ENGINE = HERE.parent
LOCK = HERE / "chromium-info.json"
FAKE = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
GOT = re.compile(r"got:\s+(sha256-[A-Za-z0-9+/=]+)")
DEPOT_TOOLS = {
    "rev": "96b9c092c0cdaa9f1ec87b0af777ec85977dee91",
    "hash": "sha256-XcnkXK9hxAdHISWT1h37Z+kUG0tnCuOoy7t6B02iU5g=",
}
JOBS = 6
RELEASES = "https://commondatastorage.googleapis.com/chromium-browser-official"
NOT_IN_TARBALL = {"src/third_party/hunspell_dictionaries"}


@dataclass(frozen=True, slots=True)
class Fod:
    """A fixed-output derivation whose hash the lock records."""

    key: str
    expr: str


async def pin() -> str:
    lines = (await anyio.Path(ENGINE / "CHROMIUM_PIN").read_text()).splitlines()
    return next(line for line in lines if line and not line.startswith("#")).strip()


async def run(*argv: str) -> tuple[int, str, str]:
    done = await anyio.run_process(list(argv), check=False)
    return done.returncode, done.stdout.decode(), done.stderr.decode()


async def nix_eval_raw(expr: str) -> str:
    rc, out, err = await run("nix", "eval", "--impure", "--raw", "--expr", expr)
    if rc != 0:
        raise RuntimeError(f"nix eval failed:\n{err}")
    return out


async def resolve_deps(nixpkgs: str, rev: str) -> dict[str, dict[str, str]]:
    depot_tools = await nix_eval_raw(
        f'(import {nixpkgs} {{}}).fetchgit {{ url = "https://chromium.googlesource.com/chromium/tools/depot_tools.git";'
        f' rev = "{DEPOT_TOOLS["rev"]}"; hash = "{DEPOT_TOOLS["hash"]}"; }}'
    )
    rc, _, err = await run("nix", "build", "--no-link", depot_tools)
    if rc != 0:
        raise RuntimeError(f"depot_tools fetch failed:\n{err}")
    script = f"{nixpkgs}/pkgs/applications/networking/browsers/chromium/depot_tools.py"
    rc, out, err = await run("python3", script, depot_tools, rev)
    if rc != 0:
        raise RuntimeError(f"depot_tools.py failed:\n{err}")
    return json.loads(out)


async def gn_lock(rev: str, deps_file: str) -> dict[str, str]:
    found = re.search(r"'gn_version': 'git_revision:([0-9a-f]+)'", deps_file)
    if found is None:
        raise RuntimeError("DEPS names no gn_version")
    gn_rev = found.group(1)
    date = await commit_date(f"https://gn.googlesource.com/gn/+/{gn_rev}")
    return {"version": f"0-unstable-{date}", "rev": gn_rev, "hash": FAKE}


async def siso_lock(deps_file: str, old: dict[str, str] | None) -> dict[str, str]:
    """The old entry while DEPS names its revision. Else no hash stays: an old one would take the old source in silence."""
    found = re.search(r"'siso_version': 'git_revision:([0-9a-f]+)'", deps_file)
    if found is None:
        raise RuntimeError("DEPS names no siso_version")
    rev = found.group(1)
    if old and old["rev"] == rev:
        return old
    date = await commit_date(f"https://chromium.googlesource.com/build/+/{rev}")
    return {
        "version": f"0-unstable-{date}",
        "rev": rev,
        "hash": FAKE,
        "vendorHash": FAKE,
    }


async def commit_date(url: str) -> str:
    rc, out, err = await run("curl", "-sf", f"{url}?format=JSON")
    if rc != 0:
        raise RuntimeError(f"commit lookup failed: {url}\n{err}")
    when = json.loads(out.split("\n", 1)[1])["committer"]["time"]
    # The zone follows, and is not there for UTC.
    day = " ".join(when.split()[:5])
    return datetime.strptime(day, "%a %b %d %H:%M:%S %Y").date().isoformat()


async def release_tarball(version: str) -> dict[str, str] | None:
    """The version's source file, by the SHA-256 that Google publishes with it."""
    name = f"chromium-{version}-lite.tar.xz"
    rc, out, err = await run(
        "curl", "-sS", "-w", "\n%{http_code}", f"{RELEASES}/{name}.hashes"
    )
    hashes, _, status = out.rpartition("\n")
    if rc != 0 or status not in ("200", "404"):
        raise RuntimeError(f"{name}.hashes: HTTP {status}\n{err}")
    if status == "404":
        return None
    digest = next(
        line.split()[1] for line in hashes.splitlines() if line.startswith("sha256 ")
    )
    sri = "sha256-" + base64.b64encode(bytes.fromhex(digest)).decode()
    return {"url": f"{RELEASES}/{name}", "hash": sri}


async def prefetch(fod: Fod) -> str:
    rc, _, err = await run("nix", "build", "--impure", "--no-link", "--expr", fod.expr)
    if rc == 0:
        raise RuntimeError(f"{fod.key} built with the placeholder hash")
    found = GOT.search(err)
    if found is None:
        raise RuntimeError(f"{fod.key}: no hash in the failure:\n{err[-3000:]}")
    return found.group(1)


async def main() -> int:
    nixpkgs = await nix_eval_raw(f"import {HERE / 'nixpkgs.nix'}")
    rev = await pin()
    lock_path = anyio.Path(LOCK)
    old = (
        json.loads(await lock_path.read_text())
        if await lock_path.exists()
        else {"DEPS": {}, "deps": {}}
    )
    resolved = await resolve_deps(nixpkgs, rev)
    rc, deps_file, err = await run(
        "sh",
        "-c",
        f"curl -sf 'https://chromium.googlesource.com/chromium/src/+/{rev}/DEPS?format=TEXT' | base64 -d",
    )
    if rc != 0:
        raise RuntimeError(f"DEPS fetch failed:\n{err}")

    lock: dict = {
        "version": (await anyio.Path(ENGINE / "CHROMIUM_VERSION").read_text()).strip(),
        "DEPS": {},
        "deps": {
            "depot_tools": DEPOT_TOOLS,
            "gn": await gn_lock(rev, deps_file),
            "npmHash": FAKE,
            "siso": await siso_lock(deps_file, old["deps"].get("siso")),
        },
    }
    tarball = await release_tarball(lock["version"])
    if tarball is not None:
        lock["tarball"] = tarball
    for path, dep in resolved.items():
        entry: dict[str, str | bool] = {
            "url": dep["url"],
            "rev": dep["rev"],
            "hash": FAKE,
        }
        if path == "src":
            entry["recompress"] = True
        before = old["DEPS"].get(path)
        if before and before["url"] == entry["url"] and before["rev"] == entry["rev"]:
            entry["hash"] = before.get("hash", FAKE)
        if tarball is not None and path not in NOT_IN_TARBALL and entry["hash"] == FAKE:
            del entry["hash"]
        lock["DEPS"][path] = entry
    old_gn = old["deps"].get("gn")
    if old_gn and old_gn["rev"] == lock["deps"]["gn"]["rev"]:
        lock["deps"]["gn"] = old_gn

    async def write() -> None:
        await lock_path.write_text(json.dumps(lock, indent=2, sort_keys=True) + "\n")

    await write()
    recipe = f"((import {HERE / 'engine.nix'} {{ }}).engine.passthru"
    fods = [
        Fod(f"DEPS:{path}", f'{recipe}.chromiumDeps."{path}")')
        for path, entry in lock["DEPS"].items()
        if entry.get("hash") == FAKE
    ]
    if lock["deps"]["gn"]["hash"] == FAKE:
        gn = lock["deps"]["gn"]
        fods.append(
            Fod(
                "gn",
                f'(import {nixpkgs} {{}}).gn.override {{ version = "{gn["version"]}"; rev = "{gn["rev"]}"; hash = ""; }}',
            )
        )
    limit = anyio.Semaphore(JOBS)
    failures: list[str] = []

    async def one(fod: Fod) -> None:
        async with limit:
            try:
                got = await prefetch(fod)
            except RuntimeError as error:
                failures.append(str(error))
                return
            kind, _, path = fod.key.partition(":")
            if kind == "DEPS":
                lock["DEPS"][path]["hash"] = got
            else:
                lock["deps"]["gn"]["hash"] = got
            await write()
            print(f"{fod.key} {got}", file=sys.stderr)

    async with anyio.create_task_group() as tg:
        for fod in fods:
            tg.start_soon(one, fod)

    # siso's modules are listed in its source, so that hash comes first.
    siso = f"(import {ENGINE.parents[2] / 'nix/native.nix'} {{ system = builtins.currentSystem; }}).siso"
    for key, attribute in (("hash", "src"), ("vendorHash", "goModules")):
        if failures or lock["deps"]["siso"][key] != FAKE:
            continue
        try:
            lock["deps"]["siso"][key] = await prefetch(
                Fod(f"siso {attribute}", f"{siso}.{attribute}")
            )
            await write()
        except RuntimeError as error:
            failures.append(str(error))

    # npm's lock lives in src, so its hash comes last.
    if not failures:
        try:
            lock["deps"]["npmHash"] = await prefetch(Fod("npm", f"{recipe}.npmDeps)"))
            await write()
        except RuntimeError as error:
            failures.append(str(error))
    for failure in failures:
        print(failure, file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(anyio.run(main))
