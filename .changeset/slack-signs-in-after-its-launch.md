---
"@domicile-desktop/benchmarks": patch
---

Slack starts with no link on every desktop and is timed to its first-run screen (the measure `slackLaunchSeconds` is now `slackFirstScreenSeconds`, so earlier chat-workload runs no longer summarize, and earlier runs of any workload aren't publishable, having no kernel recorded); the sign-in link goes to the running app afterward, untimed, and the browser starts 30 s after the signed-in client loads. Launch retries, and the summary's list of them, are gone. The VMs run the newest kernel, whose virtio-gpu times vblank events at the output's refresh, so every desktop's compositor is paced by the same clock; each run records its kernel, and the summary refuses an old, mixed or unrecorded one.
