"""Run the fork's incremental builds as one fixed user.

Nix gives each build a build user of its own choosing, and only a file's
owner may set its mtime, which git, siso and cargo all do. So the trees
under /srv/domicile-engine belong to one user, and builds reach it here:

    domicile-build-runner serve                       # the service, as that user
    domicile-build-runner run --cwd DIR --out OUT -- PROGRAM ARG...

`run` sends its environment, the program and the directory to the service,
prints the program's output as it comes, and copies the job's stage
directory (`$DOMICILE_BUILD_STAGE` in the job) to OUT. It exits with the
program's status.

A job runs to its end even when its client goes away: a killed Nix build
must not leave a tree half reset or half patched.
"""

from __future__ import annotations

import argparse
import contextlib
import functools
import grp
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Final

import anyio
import anyio.abc
from anyio.streams.buffered import BufferedByteReceiveStream

SOCKET: Final = Path(
    os.environ.get("DOMICILE_BUILD_SOCKET", "/run/domicile-build/socket")
)
ROOT: Final = Path(os.environ.get("DOMICILE_BUILD_ROOT", "/srv/domicile-engine"))
# The group of the build users it serves.
BUILDERS: Final = os.environ.get("DOMICILE_BUILD_GROUP", "nixbld")
STORE: Final = "/nix/store/"
# The variables a job gets from the service rather than from its client.
OWN_VARIABLES: Final = frozenset(
    {"HOME", "TMPDIR", "TEMP", "TMP", "TEMPDIR", "DOMICILE_BUILD_STAGE"}
)


@dataclass(frozen=True, slots=True)
class Job:
    argv: list[str]
    env: dict[str, str]
    cwd: Path


def refusal(job: Job) -> str | None:
    """Why the service will not run `job`, or None."""
    if not job.argv or not job.argv[0].startswith(STORE):
        return f"the program must be in {STORE}"
    if not job.cwd.is_absolute() or not job.cwd.resolve().is_relative_to(ROOT):
        return f"the directory must be under {ROOT}"
    return None


def parse_job(line: bytes) -> Job:
    request = json.loads(line)
    env = {str(k): str(v) for k, v in request["env"].items() if k not in OWN_VARIABLES}
    return Job(
        argv=[str(a) for a in request["argv"]], env=env, cwd=Path(request["cwd"])
    )


def peer_allowed(sock: socket.socket, builders: int) -> bool:
    """Root, or a build user: one whose primary group is `builders`."""
    creds = sock.getsockopt(
        socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize("3i")
    )
    _pid, uid, gid = struct.unpack("3i", creds)
    return uid == 0 or gid == builders


async def send(stream: anyio.abc.ByteSendStream, message: dict[str, object]) -> None:
    """Send one message, or drop it if the client is gone."""
    with contextlib.suppress(anyio.BrokenResourceError, anyio.ClosedResourceError):
        await stream.send(json.dumps(message).encode() + b"\n")


async def serve_one(client: anyio.abc.SocketStream, builders: int) -> None:
    async with client:
        if not peer_allowed(
            client.extra(anyio.abc.SocketAttribute.raw_socket), builders
        ):
            await send(client, {"error": "only build users and root may run jobs"})
            return
        reader = BufferedByteReceiveStream(client)
        job = parse_job(await reader.receive_until(b"\n", 16 * 1024 * 1024))
        if (why := refusal(job)) is not None:
            await send(client, {"error": why})
            return
        work = Path(
            await anyio.to_thread.run_sync(
                functools.partial(tempfile.mkdtemp, prefix="job-", dir=ROOT / "jobs")
            )
        )
        # mkdtemp makes it 0700, and the client, a builder of another user,
        # copies the stage out.
        await anyio.Path(work).chmod(0o755)
        stage = work / "stage"
        tmp = work / "tmp"
        await anyio.Path(stage).mkdir()
        await anyio.Path(tmp).mkdir()
        env = job.env | {
            "HOME": str(tmp),
            "TMPDIR": str(tmp),
            "DOMICILE_BUILD_STAGE": str(stage),
        }
        try:
            await send(client, {"stage": str(stage)})
            # Shielded: the job finishes even when the client goes away.
            with anyio.CancelScope(shield=True):
                status = await run_job(job, env, client)
            await send(client, {"exit": status})
            # The client copies the stage, then hangs up.
            with contextlib.suppress(
                anyio.EndOfStream, anyio.BrokenResourceError, anyio.ClosedResourceError
            ):
                await reader.receive()
        finally:
            await anyio.to_thread.run_sync(shutil.rmtree, work, True)


async def run_job(
    job: Job, env: dict[str, str], client: anyio.abc.ByteSendStream
) -> int:
    print(f"job {job.argv[0]} in {job.cwd}", file=sys.stderr, flush=True)
    async with await anyio.open_process(
        job.argv,
        cwd=job.cwd,
        env=env,
        stdin=subprocess.DEVNULL,
        stderr=subprocess.STDOUT,
    ) as process:
        if process.stdout is None:
            raise RuntimeError("the job has no stdout")
        async for chunk in process.stdout:
            await send(client, {"out": chunk.decode(errors="replace")})
        status = await process.wait()
    print(f"job {job.argv[0]} exited {status}", file=sys.stderr, flush=True)
    return status


async def serve() -> None:
    builders = grp.getgrnam(BUILDERS).gr_gid
    await anyio.Path(ROOT / "jobs").mkdir(exist_ok=True)
    with contextlib.suppress(FileNotFoundError):
        await anyio.Path(SOCKET).unlink()
    # Anyone may connect; `peer_allowed` decides who is served.
    async with await anyio.create_unix_listener(SOCKET, mode=0o666) as listener:
        await listener.serve(lambda client: serve_one(client, builders))


async def run(argv: list[str], cwd: Path, out: Path) -> int:
    request = {"argv": argv, "env": dict(os.environ), "cwd": str(cwd)}
    async with await anyio.connect_unix(SOCKET) as server:
        await server.send(json.dumps(request).encode() + b"\n")
        reader = BufferedByteReceiveStream(server)
        stage: Path | None = None
        while True:
            message = json.loads(await reader.receive_until(b"\n", 64 * 1024 * 1024))
            if "error" in message:
                print(f"domicile-build-runner: {message['error']}", file=sys.stderr)
                return 2
            if "stage" in message:
                stage = Path(message["stage"])
            elif "out" in message:
                sys.stdout.write(message["out"])
                sys.stdout.flush()
            elif "exit" in message:
                status = int(message["exit"])
                if status == 0 and stage is not None:
                    await anyio.to_thread.run_sync(
                        functools.partial(shutil.copytree, stage, out, symlinks=True)
                    )
                return status


def main() -> None:
    parser = argparse.ArgumentParser(prog="domicile-build-runner")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("serve")
    client = commands.add_parser("run")
    client.add_argument("--cwd", type=Path, required=True)
    client.add_argument("--out", type=Path, required=True)
    client.add_argument("argv", nargs="+")
    args = parser.parse_args()
    if args.command == "serve":
        anyio.run(serve)
    else:
        sys.exit(anyio.run(run, args.argv, args.cwd, args.out))


if __name__ == "__main__":
    main()
