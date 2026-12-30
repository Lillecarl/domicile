#!/usr/bin/env python3
"""Runs the engine for guard-webview-focus-crossing.sh, and holds its renderers'
compositor threads still when the shell's module asks.

A renderer hears that its page has the focus through its compositor thread, and
that a <webview>'s page was attached straight on its main thread. A slow
compositor thread, such as one that draws a desk's effects, swaps the two.

  guard-webview-focus-crossing-hold.py --log LOG -- ENGINE ARGUMENTS...

The module says `GUARD hold n` in the engine's log, and `GUARD release n`. This
answers `HELD n threads=…` there. It holds the thread in every renderer, as
nothing outside says which one is the shell's.

ptrace holds one thread, where a signal stops the whole process. It starts the
engine itself because Linux may allow ptrace only on one's own descendants.
"""

import argparse
import ctypes
import os
import re
import signal
import subprocess
import sys
import time

PTRACE_DETACH = 17
PTRACE_SEIZE = 0x4206
PTRACE_INTERRUPT = 0x4207
# waitpid's __WALL: the thread is no child of this process.
WALL = 0x40000000

libc = ctypes.CDLL(None, use_errno=True)
libc.ptrace.argtypes = [ctypes.c_long, ctypes.c_long, ctypes.c_void_p, ctypes.c_void_p]
libc.ptrace.restype = ctypes.c_long


def ptrace(request, thread):
    if libc.ptrace(request, thread, None, None) != 0:
        raise OSError(ctypes.get_errno(), "ptrace of thread %d" % thread)


def parents():
    """The parent of every process there is."""
    found = {}
    for process in filter(str.isdigit, os.listdir("/proc")):
        try:
            with open("/proc/%s/stat" % process) as file:
                # The name, in parentheses, may hold anything.
                found[int(process)] = int(file.read().rpartition(")")[2].split()[1])
        except OSError:
            pass  # It ended meanwhile.
    return found


def compositor_threads(engine):
    """The compositor threads of the processes under `engine`."""
    parent_of = parents()
    threads = []
    for process in parent_of:
        above = process
        while above in parent_of and above != engine:
            above = parent_of[above]
        if above != engine:
            continue
        try:
            for thread in os.listdir("/proc/%d/task" % process):
                with open("/proc/%d/task/%s/comm" % (process, thread)) as file:
                    if file.read().strip() == "Compositor":
                        threads.append(int(thread))
        except OSError:
            pass  # It ended meanwhile.
    return threads


def hold(engine):
    held = []
    for thread in compositor_threads(engine):
        try:
            ptrace(PTRACE_SEIZE, thread)
            ptrace(PTRACE_INTERRUPT, thread)
            os.waitpid(thread, WALL)
            held.append(thread)
        except OSError as failure:
            print("not held: %s" % failure, flush=True)
    return held


def release(held):
    for thread in held:
        try:
            ptrace(PTRACE_DETACH, thread)
        except OSError:
            pass  # Its page closed.


def follow(engine, log):
    """Does what the log asks until the engine ends."""
    held = []
    with open(log, errors="replace") as lines:
        while engine.poll() is None:
            line = lines.readline()
            if not line:
                time.sleep(0.02)
                continue
            asked = re.search(r"GUARD (hold|release) (\d+)", line)
            if asked is None:
                continue
            release(held)
            held = []
            if asked[1] == "hold":
                held = hold(engine.pid)
                print("HELD %s threads=%d" % (asked[2], len(held)), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--log", required=True, help="where the engine's output goes")
    parser.add_argument("engine", nargs="+")
    arguments = parser.parse_args()

    # So the engine ends with this.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    engine = subprocess.Popen(arguments.engine)
    try:
        follow(engine, arguments.log)
    finally:
        engine.terminate()


if __name__ == "__main__":
    main()
