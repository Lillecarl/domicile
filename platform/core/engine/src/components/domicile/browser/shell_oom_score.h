// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_SHELL_OOM_SCORE_H_
#define COMPONENTS_DOMICILE_BROWSER_SHELL_OOM_SCORE_H_

#include "base/process/process.h"
#include "base/process/process_handle.h"
#include "url/gurl.h"

namespace domicile {

// Sets a renderer's oom_score_adj. The browser passes Chrome's own
// (content::ZygoteHost::AdjustRendererOOMScore), which goes through the
// setuid sandbox's helper when the engine runs under that sandbox.
using SetOomScore = void (*)(base::ProcessHandle renderer, int score);

// Gives `renderer` the browser's own oom_score_adj through `set` if `page` is
// the shell's, so under low memory the kernel kills every page before the
// shell.
//
// Chrome launches every renderer at 300, which suits a browser: a killed tab
// reloads. The shell's renderer is the desktop, and it is usually the biggest,
// so it went first, and a dead shell ends the engine (DieIfTheShellDied). Any
// other page keeps 300, and the shell recovers it with a reload.
//
// The browser's own score and not 0: a session's processes may start above 0,
// and an unprivileged process can't go below the score it started at. Never
// below 0, which Chrome's setters refuse. Runs on a pool thread, since it
// reads and writes /proc. SadTabHelper calls it for each committed page
// (patch 0346).
void KeepTheShellAliveUnderLowMemory(const GURL& page,
                                     const base::Process& renderer,
                                     SetOomScore set);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_SHELL_OOM_SCORE_H_
