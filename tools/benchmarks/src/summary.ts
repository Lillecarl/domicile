import { z } from "zod";

/**
 * What the host reads beside each sample when the VM draws on its GPU:
 * QEMU's CPU ticks and its share of the card.
 */
const hostSampleSchema = z.object({
  gpuMib: z.number(),
  gpuPercent: z.number(),
  qemuTicks: z.number(),
  seconds: z.number(),
});

/** PSS by what backs it: anonymous memory, files (programs' and libraries'
 * code, which the kernel can drop and read again) and shared memory. */
const pssSplitSchema = z.object({
  anon: z.number(),
  file: z.number(),
  shmem: z.number(),
});

/** One reading the VM takes every few seconds of the measured window. */
const sampleSchema = z.object({
  busyTicks: z.number(),
  /** The cgroup `harnessUsec` is read from: the same in every sample. */
  harnessCgroup: z.string().optional(),
  /** The harness's own cgroup's CPU so far (µs), read with `busyTicks`;
   * read since 2026-12-17. */
  harnessUsec: z.number().optional(),
  host: hostSampleSchema.optional(),
  load1: z.number(),
  /** Some of /proc/meminfo, to say where memory no process maps is. */
  meminfoKib: z.record(z.string(), z.number()).optional(),
  // Every process's memory: never none.
  pssKib: z.number().positive(),
  /** The same PSS by what backs it; read since 2026-12-15. */
  pssSplitKib: pssSplitSchema.optional(),
  sessionPssKib: z.number(),
  sessionPssSplitKib: pssSplitSchema.optional(),
  /** Time the host gave its other work; not in `busyTicks`. */
  stealTicks: z.number().optional(),
  totalTicks: z.number(),
  usedKib: z.number(),
});

/** Why a stretch with any of crux's paused services running isn't
 * published. Their unit names are in the public dotfiles. */
function pausedReasons(paused: string[]): string[] {
  return paused.length > 0
    ? [
        `${paused.join(", ")} ran on crux (a night stops ${paused.length === 1 ? "it" : "them"})`,
      ]
    : [];
}

/** crux's heat and clocks at one end of a stretch (benchmark.py's
 * thermal): each card's nvidia-smi fields as it printed them, its CPU
 * packages' temperatures, and its CPUs' thermal throttle events so far
 * (null where the CPU counts none). */
const heatSchema = z.object({
  cpuPackageC: z.array(z.number()),
  cpuThrottleCount: z.number().nullable(),
  /** Why nvidia-smi couldn't read the card (its gpus are then empty). */
  error: z.string().optional(),
  gpus: z.array(
    z.object({
      clockEventReasons: z.string(),
      gpuTempC: z.string(),
      pstate: z.string(),
      smClockMhz: z.string(),
    }),
  ),
});

/** The rest of crux over one stretch of a run: every other runner's and
 * the Nix daemon's CPU and GPU, and the whole host's busy CPU. */
const loadSchema = z.object({
  /** crux's always-on services' CPU, together. */
  alwaysOnCpuSeconds: z.number(),
  /** Whether crux's backup pool was imported at the stretch's start or
   * end: its hand-run backup holds it imported while it copies. */
  backupImported: z.boolean().optional(),
  /** Whether crux's cameras ran at the stretch's start or end: a night
   * stops them. */
  camerasRunning: z.boolean(),
  /** Services that started, stopped or restarted in the stretch, by kind:
   * listed, not held against the night (their use is in
   * comeAndGoneCpuSeconds). */
  changed: z.array(z.string()),
  /** Services that came and went in the stretch, together. */
  comeAndGoneCpuSeconds: z.number(),
  /** crux's speed settings and software at its ends (benchmark.py's
   * speed_settings), read only for the whole run. */
  cpuPolicies: z.array(z.string()).optional(),
  /** crux's CPU by top-level cgroup over each 10 s of the window
   * (benchmark.py's crux_intervals), so a burst outside every service names
   * itself; absent from older runs and stretches other than the window. */
  cruxIntervals: z
    .array(
      z.object({
        /** By the scheduler's exact clock, when crux has it. */
        busyTickSeconds: z.number().optional(),
        cameAndWent: z.array(z.string()),
        /** A CPU went offline or came back over the interval. */
        cpusChanged: z.boolean().optional(),
        guestSeconds: z.number().nullable(),
        /** Time at least one of this runner's tasks (its VM's, the test
         * driver's, the harness's) waited for a CPU: its cgroup's CPU
         * pressure, "some". */
        ownWaitSeconds: z.number().optional(),
        rootOnly: z.object({
          system: z.number(),
          usage: z.number(),
          user: z.number(),
        }),
        rootOnlyRunSeconds: z.number().optional(),
        rootProcs: z.number().nullable(),
        runSeconds: z.number().optional(),
        seconds: z.number(),
        top: z.record(z.string(), z.number()),
        /** Every task's time waiting for a CPU on crux, summed over tasks
         * (/proc/schedstat): recorded, not held. */
        waitSeconds: z.number().optional(),
      }),
    )
    .optional(),
  /** The GPU readings' epoch at the stretch's end (on crux, the night
   * view's): a night's runs all share one. */
  gpuEpoch: z.number().optional(),
  gpuSamples: z.number(),
  hostBusySeconds: z.number(),
  /** What crux's disks (each pool's, those imported at both ends), its
   * network card, its WireGuard tunnels and its ARC did over the stretch. */
  io: z
    .object({
      arcHits: z.number().nullable(),
      arcMisses: z.number().nullable(),
      netCardBytes: z.number(),
      pools: z.record(
        z.string(),
        z.object({
          ios: z.number(),
          readSectors: z.number(),
          writtenSectors: z.number(),
        }),
      ),
      wireguardBytes: z.number(),
    })
    .optional(),
  /** Where crux's CPU outside every service went (benchmark.py's
   * kernel_work_since): kernel threads and interrupts, the CPU's modes, softirqs, the
   * kernel's memory work and KSM's scans; absent from older runs. */
  kernel: z
    .object({
      ksmFullScans: z.number().nullable(),
      modesSeconds: z.record(z.string(), z.number()),
      softirqs: z.record(z.string(), z.number()),
      threadsCpuSeconds: z.number().nullable(),
      vmstat: z.record(z.string(), z.number()),
    })
    .optional(),
  /** What crux's NFS server (kernel threads, in no service) served: bytes
   * read and written, and calls answered. */
  nfsdBytes: z.number().optional(),
  nfsdCalls: z.number().optional(),
  /** Every other service but the always-on ones and the named units,
   * together, however little each used. */
  otherServicesCpuSeconds: z.number(),
  /** Everything else on the card, unnamed; null from an older gpu-usage. */
  othersSmPercentSum: z.number().nullable(),
  /** The same on its video engines (encode, decode, JPEG). */
  othersVideoPercentSum: z.number().nullable().optional(),
  ownCpuSeconds: z.number(),
  /** The runner unit that measured it. */
  ownUnit: z.string().optional(),
  /** Which of the other services crux stops for a night (Syncthing,
   * Immich) ran at the stretch's start or end; absent from older runs. */
  pausedRunning: z.array(z.string()).optional(),
  seconds: z.number(),
  /** Every other service with any use, by kind (its name kept private). */
  services: z.array(z.object({ cpuSeconds: z.number(), kind: z.string() })),
  /** The part of othersSmPercentSum from anyone's session on crux. */
  sessionsSmPercentSum: z.number().nullable().optional(),
  /** crux's heat and clocks at the stretch's ends. */
  thermal: z.object({ end: heatSchema, start: heatSchema }).optional(),
  units: z.record(
    z.string(),
    z.object({ cpuSeconds: z.number(), smPercentSum: z.number() }),
  ),
  /** Everyone's sessions and user services. */
  userCpuSeconds: z.number(),
  /** `zpool status` lines of a scrub, resilver or trim under way. */
  zfsBusy: z.array(z.string()),
});

/** What one boot of one desktop under one workload measured. */
const runSchema = z.object({
  /** Each app's shown page's running animations. */
  animations: z.record(z.string(), z.number()).optional(),
  /** The workflow run's attempt that made it, and the run's id. */
  attempt: z.number().int().positive().optional(),
  /** Each Chromium-based program's package, as its processes ran it. */
  binaries: z.array(z.string()).optional(),
  /** Each browser page's [visibility, frozen in the window, title] at its end. */
  browserPages: z.record(z.string(), z.unknown()).optional(),
  /** Each app's browser, as its DevTools names it. */
  browsers: z.record(z.string(), z.string()).optional(),
  /** Clock reads that made a system call in one `date`: 0 on the vDSO. */
  clockSyscalls: z.number().int().optional(),
  /** The guest kernel's clock source. */
  clocksource: z.string().optional(),
  /** The commit the run's code came from. */
  commit: z.string().optional(),
  /** Each app's shown page's title (digits as #) and, in the editor, tabs. */
  content: z
    .record(z.string(), z.tuple([z.string(), z.array(z.string())]))
    .optional(),
  cores: z.number().int().positive(),
  /** The CPU the VM saw, and when the run ended. */
  cpu: z.string().optional(),
  /** Whether each app's shown page was drawn dark (prefers-color-scheme). */
  dark: z.record(z.string(), z.boolean()).optional(),
  desktop: z.string(),
  /** On a GPU run, whether each process that draws the desktop made a 3D
   * context on the card, and every process that made one. */
  drawnOnCard: z.record(z.string(), z.boolean()).optional(),
  /** The editor's processes, by program and type or script. */
  editorProcesses: z.array(z.string()).optional(),
  /** Domicile's engine build, `official` or `checked`; null elsewhere. */
  engineBuild: z.string().nullable().optional(),
  /** The editor's extensions whose activation failed. */
  extensionFailures: z.array(z.string()).optional(),
  /** The VSCodium extensions its extension host activated. */
  extensions: z.array(z.string()).optional(),
  /** Which apps' pages had the keyboard before and after the window. */
  focus: z
    .object({ after: z.array(z.string()), before: z.array(z.string()) })
    .optional(),
  /** Whether Domicile logged windows and input at debug as the apps started. */
  focusLog: z.boolean().optional(),
  gpuContexts: z.array(z.string()).optional(),
  /** On a GPU run, each app's browser's chrome://gpu feature status. */
  gpuFeatures: z
    .record(z.string(), z.record(z.string(), z.string()))
    .optional(),
  /** The test harness's own CPU (% of one core) and PSS over the window. */
  harness: z.object({ cpuPercent: z.number(), pssMib: z.number() }).optional(),
  /** The programs in the harness's cgroup as the window ended: all of
   * their CPU is taken out of the desktop's. */
  harnessProcesses: z.array(z.string()).optional(),
  hostTicksPerSecond: z.number().positive().optional(),
  /** What Domicile's Electron host warned an app reached for, or failed at. */
  hostWarnings: z.array(z.string()).optional(),
  /** The guest kernel's release (`uname -r`). */
  kernelRelease: z.string().optional(),
  /** Measures taken once per run, by name: see `MEASURES`. */
  measures: z.record(z.string(), z.number()),
  /** The rest of crux over the window and each timed step; null off crux. */
  otherLoad: z
    .object({
      /** From before the boot to the result: work in the boot or a settle,
       * outside every timed stretch. */
      run: loadSchema.optional(),
      steps: z.record(z.string(), loadSchema),
      window: loadSchema,
    })
    .nullable()
    .optional(),
  /** Each output's mode and refresh rate, as `wayland-info` lists it. */
  outputs: z.array(z.string()).optional(),
  /** What each app's shown page did over the window: DevTools' Performance
   * metrics' growth (seconds of task, script, layout and style work; layout
   * and style counts). */
  pageWork: z.record(z.string(), z.record(z.string(), z.number())).optional(),
  /** Whether each browser's main process watched the managed policy's
   * directory, by DevTools port. */
  policyWatched: z.record(z.string(), z.boolean()).optional(),
  /** Lasting processes that ended over the window, those of them that
   * started again, and services systemd restarted on its own. */
  processChanges: z
    .object({
      ended: z.array(z.string()),
      restarted: z.array(z.string()),
      services: z.array(z.string()).optional(),
    })
    .optional(),
  /** Raw readings; the summary reads each page's frames in a second. */
  raw: z
    .object({
      /** The guest's CPU (cores) over QUIET_SECONDS once the desktop was
       * up, how long the wait took, and whether it went quiet in time. */
      desktopQuiet: z
        .object({ cores: z.number(), quiet: z.boolean(), seconds: z.number() })
        .optional(),
      framesInASecond: z
        .record(z.string(), z.record(z.string(), z.number()))
        .optional(),
      /** QEMU's share of the card over the window, and in how many of its
       * samples the driver gave QEMU's share at all. */
      gpuBusy: z
        .object({ samples: z.number(), smSamples: z.number().optional() })
        .optional(),
      /** What each app already open did while a later one launched, by
       * the launch: its page's visibilities over it (null unwatched) and
       * its animation frame callbacks in a second after it; null for a
       * page not found. */
      launchNeighbors: z
        .record(
          z.string(),
          z.record(
            z.string(),
            z
              .object({
                framesAfter: z.number(),
                shown: z.array(z.string()).nullable(),
              })
              .nullable(),
          ),
        )
        .optional(),
      /** The outputs' refresh rate when the frame rate was read. */
      refreshHz: z.number().optional(),
      /** Each closed dialog's shape (its parts' developer names, roles and
       * classes; never text), so an unlabeled one names itself. */
      slackDialogShapes: z.array(z.unknown()).optional(),
      /** The Slack dialogs closed after the settle, by label. */
      slackDialogsBeforeWindow: z.array(z.string()).optional(),
      /** The Slack dialogs closed after it signed in, by label. */
      slackSignIn: z
        .object({ dialogsClosed: z.array(z.string()).optional() })
        .optional(),
    })
    .optional(),
  /** Whether each app's shown page was asked for less motion. */
  reducedMotion: z.record(z.string(), z.boolean()).optional(),
  /** The branch or tag the workflow ran from. */
  ref: z.string().optional(),
  /** What each app's pages draw WebGL with. */
  renderers: z.record(z.string(), z.string()).optional(),
  /** The pages it read again because they navigated while or after a read. */
  reread: z.array(z.string()).optional(),
  run: z.number().int(),
  /** The workflow's run number, one more each dispatch. */
  runNumber: z.number().int().positive().optional(),
  samples: z.array(sampleSchema).min(2),
  /** The run's own timings. */
  settings: z
    .object({
      intervalSeconds: z.number(),
      settleSeconds: z.number(),
      windowSeconds: z.number(),
    })
    .optional(),
  /** Domicile's word that a page stalled or a part restarted. */
  stalls: z.array(z.string()).optional(),
  /** The harness's own CPU over each timed step, and the step's length. */
  stepHarness: z
    .record(
      z.string(),
      z.object({ cpuSeconds: z.number(), seconds: z.number() }),
    )
    .optional(),
  /** CPU ticks, steal among them, at each end of each timed step. */
  stepTicks: z
    .record(
      z.string(),
      z.tuple([
        z.object({ stealTicks: z.number(), totalTicks: z.number() }),
        z.object({ stealTicks: z.number(), totalTicks: z.number() }),
      ]),
    )
    .optional(),
  /** What each DevTools port held after the window beyond this workload's
   * pages (benchmark.py's check_targets): empty when nothing. */
  targetsAfter: z.array(z.string()).optional(),
  /** The busiest threads over the window, as % of one core. */
  threads: z
    .array(z.object({ cpuPercent: z.number(), name: z.string() }))
    .optional(),
  top: z.array(
    z.object({
      name: z.string(),
      /** Its PSS less files' part; read since 2026-12-15. */
      ownKib: z.number().optional(),
      pssKib: z.number(),
    }),
  ),
  /** CPU ticks, steal among them, when the desktop came up. */
  upTicks: z
    .object({ stealTicks: z.number(), totalTicks: z.number() })
    .optional(),
  /** Pages loaded again because their site served another version. */
  variantReloads: z.array(z.string()).optional(),
  /** Each app's page: CSS width and height, and its device pixel ratio. */
  viewports: z
    .record(
      z.string(),
      z.union([
        z.tuple([z.number(), z.number()]),
        z.tuple([z.number(), z.number(), z.number()]),
      ]),
    )
    .optional(),
  /** How long the window took on the guest's clock. */
  window: z.object({ guestSeconds: z.number() }).optional(),
  /** Where the run laid each window out: x, y, width, height. */
  windows: z.array(z.array(z.number())).optional(),
  workflowRun: z.number().int().positive().optional(),
  workload: z.string(),
});

export type Run = z.infer<typeof runSchema>;
type Load = z.infer<typeof loadSchema>;

/** Said under every launch table: the two sides start from different places. */
const WARM_ENGINE =
  "Domicile's engine is already running when an app starts, so it opens a window in it; on the other desktops each app starts its own Chromium or Electron.";

/** Said under the tables of drawing on the card. */
const VIRGL_LEAN =
  "On a GPU run QEMU's virgl replays every guest GL context's commands one after another on its main thread, and switches the host's GL context between them. Domicile draws everything from one engine GPU process; the other desktops have their compositor and each app's own GPU process (Chromium's, Slack's, VSCodium's), queued behind each other and paying switches bare metal doesn't, so these lean toward Domicile beyond what its design earns.";

/** Said under the key lag tables. */
const KEY_LAG =
  "The input half only: from the kernel's stamp on the key press to a task the page posts from its next frame callback, which runs after that frame's main-thread work (style, layout, paint). Compositing and scanout after it aren't included, on any desktop. Domicile's engine reads the keyboard itself; elsewhere the compositor hands the key to the app. How many of the 20 presses each page saw is tabled too.";

/** Said under the whole-VM CPU and memory tables. */
const INDEXERS =
  "Every run is a fresh boot, as on a first login. No desktop indexes the home directory here (GNOME's LocalSearch and Plasma's Baloo are off, and Domicile's file index covers nothing).";

/** Said under the whole-VM, session, network and page-work tables: what
 * leans toward Domicile there besides its design, as the README's "What
 * differs, and why" says. */
const DOMICILE_LEANS =
  "Leaning toward Domicile here, besides its design: its engine is built with profile-guided optimization and nixpkgs' Chromium (the browser elsewhere) isn't (less CPU and page work); its Electron host starts no crash handler where stock Electron does (less memory); stock Chromium's requests that want Google API keys, and Chromium's and Slack's spellcheck dictionary downloads, which the engine has built in, add to the others' network and CPU; Slack, the browser and the editor share one network stack on Domicile; no app here is a native window, so Domicile's compositor loads no graphics driver (over 20 MiB less memory); and Domicile logs errors only (less CPU).";

/** Said under the memory in use table: what it read. */
const USED =
  "MemTotal less MemAvailable, read every 10 seconds over the window: each run's median sample.";

/** Said under the peak memory table. */
const PEAK =
  "MemTotal less MemAvailable at each run's highest sample, read every 10 seconds over the 5-minute window, after the apps started and settled: a briefer peak between readings, or one at launch, isn't seen.";

/** Said under the memory growth table: what it read. */
const GROWTH =
  "MemTotal less MemAvailable at the window's last sample less at its first, each run's.";

/** Said under the session memory tables: what they read. */
const SESSION_READ =
  "The PSS of every process whose real user is the session's (alice), summed, read every 10 seconds over the window: each run's median sample.";

/** Said under the session memory table. */
const SESSION =
  "The user's processes only: system services a desktop runs as other users (GNOME's gdm, Plasma's sddm, and the accounts-daemon both run) aren't in it. The whole-VM tables count them.";

/** Said under the session memory table, not the one less files. */
const SESSION_LEAN =
  "It counts the code and other files each process maps, which the kernel can drop, and each Chromium-based app on the other desktops maps its own copy of Chromium's code where Domicile's apps share one engine: a lean toward Domicile.";

/** Said under the session memory table less files. */
const SESSION_OWN =
  "The session's PSS without its file-backed part: programs' and libraries' code and other mapped files, which the kernel can drop and read again, so the whole-VM tables (MemTotal less MemAvailable) mostly leave it out. Each Chromium-based app on the other desktops maps its own copy of Chromium's code, where Domicile's apps share one engine, so the session table above leans toward Domicile by that code; this one doesn't lean by that code.";

/**
 * Each once-per-run measure's table title, unit and a note under it, in
 * table order.
 */
const MEASURES: Readonly<
  Record<
    string,
    {
      /** Grows with the area drawn, so a smaller page explains a gap:
       * `true` for all the apps' pages together, an app's name for that
       * app's page alone. */
      areaScaled?: true | string;
      /** Leans toward Domicile by design: tallied apart. */
      byDesign?: true;
      /** Drawing on the card, which virgl leans toward Domicile: tallied
       * apart. */
      virgl?: true;
      compare?: false;
      higherIsBetter?: true;
      note?: string;
      title: string;
      unit: string;
    }
  >
> = {
  browserFirstPaintSeconds: {
    byDesign: true,
    note: `${WARM_ENGINE} Domicile opens the page last, after the other two and the split beside Slack.`,
    title: "Browser: start to Hacker News first drawn",
    unit: " s",
  },
  browserLaunchSeconds: {
    byDesign: true,
    note: `${WARM_ENGINE} Domicile opens each page with its own \`domicile open\`, from one command in the VM, and splits the first beside Slack before opening the rest; Chromium is given all three at once. Real sites, so the network counts.`,
    title: "Browser: start to every page loaded",
    unit: " s",
  },
  editorLaunchSeconds: {
    byDesign: true,
    note: `${WARM_ENGINE} Elsewhere the clock also holds VSCodium's own \`codium\` launcher (an Electron run as Node that starts the main process), which Domicile follows past to the app; on Domicile it holds the hand-off through \`domicile exec\`.`,
    title: "Editor: start to workbench ready",
    unit: " s",
  },
  frameRate: {
    // Measured on the browser's page alone.
    areaScaled: "browser",
    higherIsBetter: true,
    note: `How often the page's requestAnimationFrame callback ran, not frames shown on screen. Read it against each desktop's refresh rate, under What each ran on. ${VIRGL_LEAN}`,
    title:
      "Animation frame callbacks per second (requestAnimationFrame) of an animated page",
    unit: " /s",
    virgl: true,
  },
  gpuBusyPercent: {
    areaScaled: true,
    note: VIRGL_LEAN,
    title: "GPU busy, averaged over the window (read on the host)",
    unit: "%",
    virgl: true,
  },
  inputLagMs: {
    byDesign: true,
    note: KEY_LAG,
    title: "Key press to the page's next frame, input half (median)",
    unit: " ms",
  },
  inputLagP95Ms: {
    byDesign: true,
    note: KEY_LAG,
    title:
      "Key press to the page's next frame, input half (95th percentile of 20 presses: about the second slowest)",
    unit: " ms",
  },
  keysAnswered: {
    // A check, not a measure: fewer than 20 isn't publishable at all.
    compare: false,
    title: "Key presses the page saw, of 20",
    unit: "",
  },
  longFrames: {
    // Measured on the browser's page alone.
    areaScaled: "browser",
    note: `A callback 1.5 or more of the output's refresh periods after the last, so at least one refresh went by without one: a page held to every other refresh is late on every frame. ${VIRGL_LEAN}`,
    title:
      "Frame cadence: late animation frame callbacks of an animated page (per 10 s)",
    unit: "",
    virgl: true,
  },
  networkMib: {
    // Two of its leans (the API-key requests, the dictionaries) can't be
    // taken out: counted apart.
    byDesign: true,
    note: `Bytes eth0 received and sent over the window, per 300 seconds: the apps' background traffic and the desktop's own in the window (manganese's wallpaper photos are downloaded at login, before it). ${DOMICILE_LEANS}`,
    title: "Network traffic over the window",
    unit: " MiB",
  },
  presentedFrameRate: {
    higherIsBetter: true,
    note: `Every frame the guest flushed to its output while the browser's page animated (virtio-gpu's resource flushes, counted in the guest's kernel): what the compositor put on screen, whatever drew it, at most the refresh rate. ${VIRGL_LEAN}`,
    title: "Frames put on screen per second while a page animates",
    unit: " /s",
    virgl: true,
  },
  slackFirstScreenSeconds: {
    byDesign: true,
    note: `${WARM_ENGINE} The first-run screen is light, so this is mostly start-up, which the warm engine shortens most, plus that screen's fetch from Slack's servers. On Domicile the clock also holds the hop through \`domicile exec\` to the compositor. The sign-in comes after, untimed.`,
    title: "Slack: start to its first-run screen loaded",
    unit: " s",
  },
  storeMib: {
    byDesign: true,
    note: "Every store also holds the benchmark's own tools. Domicile's holds Slack and VSCodium without the Electron they bundle (`lib.withoutElectron`), and no Chromium: its engine is the browser and runs both apps. The others hold stock Chromium, Slack and VSCodium.",
    title:
      "Installed size (the VM's whole Nix store; Domicile's Slack and VSCodium without their Electron)",
    unit: " MiB",
  },
};

/**
 * The median of a measure across runs, its lowest and highest run, and how
 * many runs took it.
 */
type Spread = { max: number; median: number; min: number; runs: number };

/** A desktop under a workload, across its runs. */
export type Row = {
  cpuPercent: Spread;
  desktop: string;
  /** Memory in use at the window's end less at its start. */
  driftMib: Spread;
  /** Read on the host, for runs on its GPU. */
  host?: { gpuMib: Spread; qemuCpuPercent: Spread };
  load1: Spread;
  /** Once-per-run measures, by name. */
  measures: Record<string, Spread>;
  /** The most memory in use at any sample. */
  peakMib: Spread;
  /** The pages any run read again on a later document, by run. */
  reread: string[];
  /** Each page a run loaded again for its site's other version, by run. */
  variantReloads: string[];
  runs: number;
  sessionPssMib: Spread;
  /** The CPU models its runs ran on. */
  cpus: string[];
  /** Each Chromium-based program's package, Domicile's engine build, and
   * each distinct set of editor extensions its runs activated. */
  binaries: string[];
  /** The commits its runs' code came from, "unrecorded" for a run without. */
  commits: string[];
  engineBuilds: string[];
  extensionSets: string[][];
  /** What Domicile's Electron host warned, across its runs. */
  hostWarnings: string[];
  /** What each app's pages draw WebGL with, in its first run. */
  renderers: Record<string, string>;
  /** Each GPU feature any run's app did off the card, by run. */
  offTheCard: string[];
  /** The outputs' modes and each app's page size, in its first run. */
  outputs: string[];
  viewports: Record<string, [number, number] | [number, number, number]>;
  /** Each app's page area (CSS pixels), its median over the runs. */
  areas: Record<string, number>;
  /** The editor's extensions that failed to activate, by run. */
  extensionFailures: string[];
  /** Each distinct focus its runs had, before and after the window. */
  focus: string[];
  /** The workflow attempts its runs came from. */
  attempts: number[];
  /** The workflow runs its runs came from. */
  workflowRuns: number[];
  /** The GPU readings' epochs its runs saw (crux's night view's). */
  gpuEpochs: number[];
  /** The runner units that measured its runs. */
  ownUnits: string[];
  /** crux's speed settings and software its runs saw, each run's joined. */
  cpuPolicies: string[];
  /** The clock sources its runs had. */
  clocksources: string[];
  /** The guest kernels its runs ran, "unrecorded" for a run without. */
  kernels: string[];
  /** Each app's browser, in its first run. */
  browsers: Record<string, string>;
  /** Each app's most running animations in any run. */
  animations: Record<string, number>;
  /** Each app whose shown page was drawn dark, or whose scheme wasn't
   * recorded, in any run. */
  darkPages: string[];
  /** Each app whose shown page was asked for less motion, or whose
   * preference wasn't recorded, in any run. */
  reducedMotionPages: string[];
  /** The test harness's own CPU (% of one core) and PSS, medians. */
  harness?: { cpuPercent: number; pssMib: number };
  /** Whether a run's CPU still holds the harness's (one read before each
   * sample recorded it): the CPU table then allows for it. */
  cpuHoldsHarness: boolean;
  /** The programs in the harness's cgroup as any run's window ended. */
  harnessProcesses: string[];
  /** The test harness's own CPU (% of one core) over each timed step,
   * medians: its polling while an app starts. */
  stepHarness: Record<string, number>;
  /** Runs with no workflow run, attempt or clock source recorded. */
  unattributed: number;
  /** Runs missing a record the gates read (steal over the launches, what
   * pages showed, their states, animations, stalls, host warnings): an
   * older or hand-made file, which would pass those gates unchecked. */
  incomplete: number;
  /** Each page that ran fewer than THROTTLED_FRAMES animation frames in a
   * second, before or after the window, in any run. */
  slowPages: string[];
  /** Whether two runs of the group share a run number: one counted twice. */
  repeatedRuns: boolean;
  /** Every process that made a 3D context on the card, in any run. */
  gpuContexts: string[];
  /** Each app's page's work over the window, each metric's median. */
  pageWork: Record<string, Record<string, number>>;
  /** Each app's page's task seconds over the window: its least and most
   * over the runs. */
  pageTaskSpread: Record<string, { min: number; max: number }>;
  /** The Slack dialogs the harness closed, by label: in how many runs. */
  slackDialogsClosed: Record<string, number>;
  /** Their shapes as JSON, each once with the runs that had it. */
  slackDialogShapes: string[];
  /** What each app's page showed, and each browser page's state, in its
   * first run, as JSON: compared with Domicile's. */
  shown: Record<string, string>;
  /** The stall, restart and crash lines, by run. */
  stalls: string[];
  /** Each distinct run timing its runs had. */
  settings: string[];
  /** The most CPU the host took for its other work, in any run, from the
   * desktop coming up to the window's end, unrounded. */
  stealWorst: number;
  /** Lasting processes that started again or ended over the window,
   * services systemd restarted, pages beyond the workload's after it, and
   * crux's CPU heat throttles over any stretch, by run. */
  restarted: string[];
  ended: string[];
  serviceRestarts: string[];
  targetsAfter: string[];
  throttled: string[];
  /** Each run whose desktop never went quiet before its settle. */
  notQuiet: string[];
  /** Each browser that didn't watch the managed policy's directory, by run. */
  policyUnwatched: string[];
  /** What each app already open did while a later one launched, across
   * the runs: its visibilities over the launch (each run's distinct
   * sequence) and its frame callbacks in a second after it. */
  neighbors: {
    app: string;
    frames?: [number, number];
    launch: string;
    shown: string;
  }[];
  /** crux's heat and clocks at the window's ends, over the runs: the
   * card's temperature and shader clock, its power states, and the CPU
   * packages' temperature. */
  heat?: {
    cpuC: [number, number];
    gpuC: [number, number];
    pstates: string[];
    smMhz: [number, number];
  };
  /** What crux's disks, network and ARC did over the window, medians. */
  hostIo?: {
    arcHits: number | undefined;
    arcMisses: number | undefined;
    cardMib: number;
    readMib: number;
    wireguardMib: number;
    writtenMib: number;
  };
  /** Each time in any run that something else on crux worked: a runner on
   * its GPU, a service but its always-on ones over OTHER_CPU of a core, a
   * session, or a pool's scrub or trim. */
  otherLoad: string[];
  /** The rest of crux's CPU over the window (all but this runner's), as %
   * of one core, median; none off crux. */
  restOfHost?: number;
  /** Whether the night held the rest of crux by exact run time. */
  restOfHostExact?: boolean;
  /** The same, each run's, lowest to highest. */
  restOfHostRange?: [number, number];
  /** The rest of the card over the window, % busy, median; null when a
   * run's gpu-usage didn't total it. */
  othersGpu?: number | null;
  /** The same on the card's video engines. */
  othersVideo?: number | null;
  /** Runs whose clock reads made a system call, or weren't checked. */
  clockSyscalls: number;
  /** Runs that logged Domicile's focus at debug as the apps started. */
  focusLogged: number;
  /** The branches or tags its runs' workflow ran from, other than main. */
  otherRefs: string[];
  /** Runs whose animation callbacks ran faster than the output refreshes. */
  fastFrames: string[];
  /** GPU runs, and those of them where the driver gave QEMU's share of the
   * card in any sample. */
  smSampled: { runs: number; sampled: number };
  /** The editor's processes, in its first run. */
  editorProcesses: string[];
  /** What differed between its own runs' setups: outputs, page sizes, the
   * apps' renderers. */
  setupVaries: string[];
  /** CPU the host took for its other work, for runs that read it. */
  stealPercent?: Spread;
  /** The session's PSS less its file-backed part, for runs that read it. */
  sessionOwnMib?: Spread;
  /** The programs holding the most memory, by their median run. */
  programs: { mib: number; name: string }[];
  /** The busiest threads by their median run, for groups that read them. */
  threads?: { cpuPercent: number; name: string }[];
  usedMib: Spread;
  workload: string;
};

/** Parses a run's JSON as the VM wrote it. */
export const parseRun = (json: string): Run =>
  runSchema.parse(JSON.parse(json));

/** The value at `index`, which the caller knows is in range. */
const at = (values: readonly number[], index: number): number => {
  const value = values.at(index);
  if (value === undefined) {
    throw new Error(`no value at ${String(index)} of ${String(values.length)}`);
  }
  return value;
};

/** The middle value, or the mean of the middle two. */
const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (at(sorted, middle - 1) + at(sorted, middle)) / 2
    : at(sorted, middle);
};

/** The median and range of a measure across runs. */
const spread = (values: readonly number[]): Spread => ({
  max: Math.max(...values),
  median: median(values),
  min: Math.min(...values),
  runs: values.length,
});

/** KiB as whole MiB. */
const mib = (kib: number): number => Math.round(kib / 1024);

/** /proc/stat's ticks a second: USER_HZ, which the kernel's ABI fixes at
 * 100 on x86 whatever its own tick rate (CONFIG_HZ). */
const USER_HZ = 100;

/** Whether every sample of a run read the harness's CPU, from one cgroup. */
const harnessRead = (run: Run): boolean =>
  run.samples.every(
    (sample) =>
      sample.harnessUsec !== undefined && sample.harnessCgroup !== undefined,
  ) && new Set(run.samples.map((sample) => sample.harnessCgroup)).size === 1;

/** Cores kept busy over the window, less the harness's own CPU (its
 * sampler's walk of every process costs more on a desktop with more of
 * them), as a percentage of one core. */
const cpuPercent = (run: Run): number => {
  const first = run.samples[0];
  const last = run.samples.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error(`${run.desktop}/${run.workload} has no samples`);
  }
  // CPU-seconds over all cores (the ticks sum every CPU), not wall time.
  const cpuSeconds = (last.totalTicks - first.totalTicks) / USER_HZ;
  let harness = 0;
  // Unrecorded (older runs): the harness stays in, the run counts as
  // incomplete, and the CPU table allows for it.
  if (
    harnessRead(run) &&
    first.harnessUsec !== undefined &&
    last.harnessUsec !== undefined
  ) {
    if (last.harnessUsec < first.harnessUsec) {
      throw new Error(
        `${run.desktop}/${run.workload}: the harness's CPU went backwards`,
      );
    }
    harness = (last.harnessUsec - first.harnessUsec) / 1e6 / cpuSeconds;
  }
  // Ticks sample, the cgroup counts exactly: where the harness is most of
  // the little the VM does (the console), the two can cross below 0.
  const busy = Math.max(
    0,
    (last.busyTicks - first.busyTicks) / (last.totalTicks - first.totalTicks) -
      harness,
  );
  // To a tenth: at rest the whole VM keeps a few percent of a core busy.
  return Math.round(busy * run.cores * 1000) / 10;
};

/** CPU the host took for its other work, as a percentage of one core. */
const stealPercent = (run: Run): number | undefined => {
  const first = run.samples[0];
  const last = run.samples.at(-1);
  if (first?.stealTicks === undefined || last?.stealTicks === undefined) {
    return undefined;
  }
  const stolen =
    (last.stealTicks - first.stealTicks) / (last.totalTicks - first.totalTicks);
  return Math.round(stolen * run.cores * 100);
};

/**
 * The most CPU the host took for its other work in a run, as % of one
 * core, unrounded: from the desktop coming up to the window, in each timed
 * step (each launch, the smoothness and key tests), over the window, and
 * in each of its 10-second intervals, so a short burst counts too.
 */
const stealWorst = (run: Run): number => {
  const first = run.samples[0];
  const last = run.samples.at(-1);
  // A window with no steal recorded can't be shown free of it.
  if (first?.stealTicks === undefined || last?.stealTicks === undefined) {
    return Number.POSITIVE_INFINITY;
  }
  const share = (
    from: { stealTicks?: number | undefined; totalTicks: number } | undefined,
    to: { stealTicks?: number | undefined; totalTicks: number } | undefined,
  ) =>
    from?.stealTicks === undefined ||
    to?.stealTicks === undefined ||
    to.totalTicks <= from.totalTicks
      ? 0
      : ((to.stealTicks - from.stealTicks) /
          (to.totalTicks - from.totalTicks)) *
        run.cores *
        100;
  return Math.max(
    share(run.upTicks, first),
    share(first, last),
    ...Object.values(run.stepTicks ?? {}).map(([from, to]) => share(from, to)),
    ...run.samples.slice(1).map((to, at) => share(run.samples[at], to)),
  );
};

/** The host's readings, which a run has on every sample or on none. */
const hostSamples = (run: Run) => {
  const host = run.samples.flatMap((sample) =>
    sample.host === undefined ? [] : [sample.host],
  );
  if (host.length === 0) {
    return undefined;
  }
  if (host.length !== run.samples.length) {
    throw new Error(
      `${run.desktop}/${run.workload} has host readings on some samples only`,
    );
  }
  return host;
};

/** QEMU's CPU, its GPU share and its GPU memory over the window. */
const hostMeasures = (run: Run) => {
  const host = hostSamples(run);
  if (host === undefined) {
    return undefined;
  }
  if (run.hostTicksPerSecond === undefined) {
    throw new Error(
      `${run.desktop}/${run.workload} has host readings but no tick rate`,
    );
  }
  const first = at(
    host.map((h) => h.qemuTicks),
    0,
  );
  const last = at(
    host.map((h) => h.qemuTicks),
    host.length - 1,
  );
  const seconds =
    at(
      host.map((h) => h.seconds),
      host.length - 1,
    ) -
    at(
      host.map((h) => h.seconds),
      0,
    );
  return {
    // Whole MiB, as every other memory figure: of an even count of
    // samples the median is a mean.
    gpuMib: Math.round(median(host.map((h) => h.gpuMib))),
    qemuCpuPercent: Math.round(
      ((last - first) / run.hostTicksPerSecond / seconds) * 100,
    ),
  };
};

/** The host's measures across a group's runs: on every run, or on none. */
const hostSpread = (
  measured: readonly ReturnType<typeof hostMeasures>[],
  name: string,
): Row["host"] => {
  const present = measured.flatMap((m) => (m === undefined ? [] : [m]));
  if (present.length === 0) {
    return undefined;
  }
  if (present.length !== measured.length) {
    throw new Error(`${name} mixes runs with and without host readings`);
  }
  return {
    gpuMib: spread(present.map((m) => m.gpuMib)),
    qemuCpuPercent: spread(present.map((m) => m.qemuCpuPercent)),
  };
};

/** Memory in use at the last sample less at the first. */
const driftMib = (run: Run): number => {
  const first = run.samples[0];
  const last = run.samples.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error(`${run.desktop}/${run.workload} has no samples`);
  }
  return mib(last.usedKib - first.usedKib);
};

/** The session's PSS that files don't back (anonymous and shared memory),
 * the median over the window; when every sample read it. */
const sessionOwnMib = (run: Run): number | undefined => {
  const own = run.samples.map((s) =>
    s.sessionPssSplitKib === undefined
      ? undefined
      : s.sessionPssSplitKib.anon + s.sessionPssSplitKib.shmem,
  );
  return own.every((kib) => kib !== undefined) && own.length > 0
    ? mib(median(own as number[]))
    : undefined;
};

/** One run's measures: medians over its window, and its CPU. */
const perRun = (run: Run) => ({
  cpuPercent: cpuPercent(run),
  driftMib: driftMib(run),
  host: hostMeasures(run),
  load1: median(run.samples.map((sample) => sample.load1)),
  measures: run.measures,
  peakMib: mib(Math.max(...run.samples.map((sample) => sample.usedKib))),
  sessionOwnMib: sessionOwnMib(run),
  sessionPssMib: mib(median(run.samples.map((s) => s.sessionPssKib))),
  stealPercent: stealPercent(run),
  usedMib: mib(median(run.samples.map((sample) => sample.usedKib))),
});

/** Steal across a group's runs, when every run read it. */
const stealSpread = (
  stolen: readonly (number | undefined)[],
): Pick<Row, "stealPercent"> => {
  const read = stolen.flatMap((s) => (s === undefined ? [] : [s]));
  return read.length === stolen.length && read.length > 0
    ? { stealPercent: spread(read) }
    : {};
};

/** The session's own memory across a group's runs, when every run read it. */
const ownSpread = (
  own: readonly (number | undefined)[],
): Pick<Row, "sessionOwnMib"> => {
  const read = own.flatMap((m) => (m === undefined ? [] : [m]));
  return read.length === own.length && read.length > 0
    ? { sessionOwnMib: spread(read) }
    : {};
};

/** How many of a group's busiest threads its summary names. */
const BUSIEST = 15;

/**
 * Each thread's median across the runs, a run it spent nothing in counting as
 * nothing, busiest first; when every run read its threads.
 */
const threadMedians = (group: readonly Run[]): Pick<Row, "threads"> => {
  const read = group.flatMap((run) =>
    run.threads === undefined ? [] : [run.threads],
  );
  if (read.length === 0 || read.length !== group.length) {
    return {};
  }
  const names = new Set(read.flatMap((threads) => threads.map((t) => t.name)));
  const threads = [...names]
    .map((name) => ({
      cpuPercent: median(
        read.map(
          (threads) => threads.find((t) => t.name === name)?.cpuPercent ?? 0,
        ),
      ),
      name,
    }))
    .toSorted((a, b) => b.cpuPercent - a.cpuPercent)
    .slice(0, BUSIEST);
  return { threads };
};

/** How many of a group's biggest programs its summary names. */
const BIGGEST = 12;

/**
 * Each program's median memory across the runs, a run it held nothing in
 * counting as nothing, biggest first.
 */
const programMedians = (group: readonly Run[]): Row["programs"] =>
  [...new Set(group.flatMap((run) => run.top.map((program) => program.name)))]
    .map((name) => ({
      mib: mib(
        median(
          group.map((run) => run.top.find((p) => p.name === name)?.pssKib ?? 0),
        ),
      ),
      name,
    }))
    .toSorted((a, b) => b.mib - a.mib)
    .slice(0, BIGGEST);

/** Each once-per-run measure across a group's runs, which all took it. */
const measureSpreads = (
  group: readonly Run[],
  name: string,
): Record<string, Spread> => {
  const names = [...new Set(group.flatMap((run) => Object.keys(run.measures)))];
  return Object.fromEntries(
    names.flatMap((measure) => {
      const values = group.flatMap((run) => {
        const value = new Map(Object.entries(run.measures)).get(measure);
        if (value === undefined) {
          throw new Error(`${name} took ${measure} on some runs only`);
        }
        // A launch timed on a page's other version did other work: left
        // out (`variantReloads`).
        return measure === "browserLaunchSeconds" &&
          (run.variantReloads ?? []).length > 0
          ? []
          : [value];
      });
      return values.length === 0 ? [] : [[measure, spread(values)]];
    }),
  );
};

/** Groups runs by desktop and workload: desktops as they first appear,
 * each one's workloads as apps are added (`workloadsOf`). */
export const summarize = (runs: readonly Run[]): Row[] => {
  const baseline = alwaysOnBaseline(runs);
  return summarizeWith(runs, baseline);
};

/** crux's always-on services' and the rest of crux's usual CPU over a
 * night, as a share of one core: the median of every run's window. A
 * stretch past it by ALWAYS_ON_EXTRA (REST_OF_HOST_EXTRA) is one of their
 * bursts (an upload's thumbnails, a backup's `zfs send`), which some
 * desktops would get and others not. */
const alwaysOnBaseline = (runs: readonly Run[]): Baseline => {
  const windows = runs.flatMap((run) =>
    run.otherLoad?.window === undefined ? [] : [run.otherLoad.window],
  );
  // One measure for the whole night: a median over both would mix them.
  const exact =
    windows.length > 0 &&
    windows.every((load) => exactBusySeconds(load) !== undefined);
  const over = (
    pick: (load: Load) => number | undefined,
    among: readonly Run[] = runs,
  ) => {
    const rates = among.flatMap((run) => {
      const window = run.otherLoad?.window;
      const rate = window === undefined ? undefined : pick(window);
      return rate === undefined || !Number.isFinite(rate) ? [] : [rate];
    });
    return rates.length === 0 ? undefined : median(rates);
  };
  // Over the timed steps apart: a few seconds each, which may see crux
  // otherwise than 5-minute windows do.
  const overSteps = (cpuSeconds: (load: Load) => number) => {
    const rates = runs.flatMap((run) =>
      Object.values(run.otherLoad?.steps ?? {}).flatMap((load) =>
        load.seconds > 0 ? [cpuSeconds(load) / load.seconds] : [],
      ),
    );
    return rates.length === 0 ? undefined : median(rates);
  };
  const restTicks = over((load) =>
    load.seconds > 0 ? restCpu(load, false) / load.seconds : undefined,
  );
  // The VM's usual wait for a CPU, over windows within the tick gate only:
  // each desktop and workload's, as a desktop's own threads wait behind
  // each other more or less; each workload's for a desktop with none.
  const quietWait = (load: Load) => {
    const wait = ownWaitSeconds(load);
    return wait === undefined ||
      load.seconds <= 0 ||
      restTicks === undefined ||
      pastTicks(load, restTicks)
      ? undefined
      : wait / load.seconds;
  };
  const waitBy = (key: (run: Run) => string) =>
    new Map(
      Map.groupBy(runs, key)
        .entries()
        .map(([name, among]) => [name, over(quietWait, among)]),
    );
  return {
    cpu: over((load) =>
      load.seconds > 0 ? load.alwaysOnCpuSeconds / load.seconds : undefined,
    ),
    cpuSteps: overSteps((load) => load.alwaysOnCpuSeconds),
    exact,
    ownWait: waitBy((run) => `${run.desktop}\0${run.workload}`),
    ownWaitWorkload: waitBy((run) => run.workload),
    rest: over((load) =>
      load.seconds > 0 ? restCpu(load, exact) / load.seconds : undefined,
    ),
    restTicks,
    sm: over((load) =>
      load.gpuSamples > 0 && load.othersSmPercentSum !== null
        ? load.othersSmPercentSum / load.gpuSamples
        : undefined,
    ),
    video: over((load) =>
      load.gpuSamples > 0 &&
      load.othersVideoPercentSum !== null &&
      load.othersVideoPercentSum !== undefined
        ? load.othersVideoPercentSum / load.gpuSamples
        : undefined,
    ),
  };
};

/** The night's medians of crux's always-on services' CPU and the rest of
 * crux's (a share of one core), and of the rest of the card's busy share on
 * its shader cores and video engines (%). */
type Baseline = {
  cpu: number | undefined;
  cpuSteps: number | undefined;
  /** Whether the rest of crux is held by exact run time (`restCpu`): only
   * when every window of the night read it. */
  exact: boolean;
  /** The median VM wait for a CPU, a share of the window, over windows
   * within the tick gate: by desktop and workload, and by workload. */
  ownWait: Map<string, number | undefined>;
  ownWaitWorkload: Map<string, number | undefined>;
  rest: number | undefined;
  /** The rest of crux's median by the tick, on an exact night. */
  restTicks: number | undefined;
  sm: number | undefined;
  video: number | undefined;
};

/** Whether a window's rest of crux by the tick went past the tick gate:
 * its night's median by the tick (capped) plus the allowance. */
const pastTicks = (load: Load, usualTicks: number): boolean =>
  restCpu(load, false) >
  REST_OF_HOST_SECONDS +
    (Math.min(usualTicks, REST_OF_HOST_CEILING) + REST_OF_HOST_EXTRA) *
      load.seconds;

/** All of crux's busy CPU over a stretch but this runner's: its kernel
 * threads (ZFS's, which also write the VM's disk; a `zfs send`'s), the GPU
 * sampler and every other service and session. On an `exact` night by the
 * scheduler's exact run time plus interrupts: /proc/stat counts by the
 * tick, and on crux ticks have shown 0.6 of a core busy in user mode in a
 * window when no task ran it (the 12-30 runs: ticks 280-310 s, run time
 * 118-129 s as in every other window, the desktop's own CPU unchanged);
 * otherwise by the tick, as older runs have only that. */
const restCpu = (load: Load, exact: boolean): number =>
  ((exact ? exactBusySeconds(load) : undefined) ?? load.hostBusySeconds) -
  load.ownCpuSeconds;

/** crux's busy CPU over a stretch by the scheduler's exact run time, plus
 * its interrupts (exact on crux's kernel; the share that lands while a task
 * runs counts twice, about 1 s a window, which errs toward refusing).
 * Undefined unless the intervals cover the stretch, each read run time and
 * the VM's wait, no CPU went offline or came back, and none reads less run
 * time than the top-level cgroups used (run time is added as a task leaves
 * its CPU, so a long-running one would show late). */
const exactBusySeconds = (load: Load): number | undefined => {
  const intervals = load.cruxIntervals ?? [];
  const covered = intervals.reduce((sum, i) => sum + i.seconds, 0);
  if (
    intervals.length === 0 ||
    load.kernel === undefined ||
    Math.abs(covered - load.seconds) > 1 ||
    intervals.some(
      (i) =>
        i.runSeconds === undefined ||
        i.runSeconds < 0 ||
        i.cpusChanged !== false ||
        i.ownWaitSeconds === undefined ||
        (i.rootOnlyRunSeconds ?? 0) < -0.5,
    )
  ) {
    return undefined;
  }
  return (
    intervals.reduce((sum, i) => sum + (i.runSeconds ?? 0), 0) +
    (load.kernel.modesSeconds.irq ?? 0) +
    (load.kernel.modesSeconds.softirq ?? 0)
  );
};

/** This runner's VM's time waiting for a CPU over a stretch, where every
 * interval read it. */
const ownWaitSeconds = (load: Load): number | undefined => {
  const intervals = load.cruxIntervals ?? [];
  return intervals.length === 0 ||
    intervals.some((i) => i.ownWaitSeconds === undefined)
    ? undefined
    : intervals.reduce((sum, i) => sum + (i.ownWaitSeconds ?? 0), 0);
};

const summarizeWith = (runs: readonly Run[], baseline: Baseline): Row[] =>
  Map.groupBy(runs, (run) => `${run.desktop}\0${run.workload}`)
    .values()
    .map((group) => {
      const measured = group.map(perRun);
      const [first] = group;
      if (first === undefined) {
        throw new Error("a group with no runs");
      }
      const host = hostSpread(
        measured.map((m) => m.host),
        `${first.desktop}/${first.workload}`,
      );
      return {
        cpuPercent: spread(measured.map((m) => m.cpuPercent)),
        cpus: [
          ...new Set(
            group.flatMap((run) => (run.cpu === undefined ? [] : [run.cpu])),
          ),
        ],
        desktop: first.desktop,
        driftMib: spread(measured.map((m) => m.driftMib)),
        ...(host === undefined ? {} : { host }),
        animations: Object.fromEntries(
          [
            ...new Set(
              group.flatMap((run) => Object.keys(run.animations ?? {})),
            ),
          ].map((app) => [
            app,
            Math.max(...group.map((run) => run.animations?.[app] ?? 0)),
          ]),
        ),
        attempts: [
          ...new Set(group.flatMap((run) => run.attempt ?? [])),
        ].toSorted((a, b) => a - b),
        binaries: [
          ...new Set(group.flatMap((run) => run.binaries ?? [])),
        ].toSorted(),
        browsers: first.browsers ?? {},
        clocksources: [
          ...new Set(group.flatMap((run) => run.clocksource ?? [])),
        ].toSorted(),
        commits: [
          ...new Set(group.map((run) => run.commit ?? "unrecorded")),
        ].toSorted(),
        kernels: [
          ...new Set(group.map((run) => run.kernelRelease ?? "unrecorded")),
        ].toSorted(),
        ...(group.every((run) => run.harness !== undefined)
          ? {
              harness: {
                cpuPercent: median(
                  group.map((run) => run.harness?.cpuPercent ?? 0),
                ),
                pssMib: median(group.map((run) => run.harness?.pssMib ?? 0)),
              },
            }
          : {}),
        clockSyscalls: group.filter((run) => run.clockSyscalls !== 0).length,
        cpuHoldsHarness: group.some((run) => !harnessRead(run)),
        darkPages: [
          ...new Set(
            group.flatMap((run) =>
              workloadApps(run.workload).flatMap((app) =>
                run.dark?.[app] === false
                  ? []
                  : [run.dark?.[app] === true ? app : `${app} (unrecorded)`],
              ),
            ),
          ),
        ].toSorted(),
        editorProcesses: first.editorProcesses ?? [],
        engineBuilds: [
          ...new Set(
            group.flatMap((run) => {
              if (run.engineBuild === undefined || run.engineBuild === null) {
                // Only Domicile has an engine build to record.
                return run.desktop.startsWith(DOMICILE) ? ["unrecorded"] : [];
              } else {
                return [run.engineBuild];
              }
            }),
          ),
        ],
        extensionFailures: group.flatMap((run) =>
          (run.extensionFailures ?? []).map(
            (name) => `run ${String(run.run)}: ${name}`,
          ),
        ),
        extensionSets: [
          ...new Map(
            group
              .filter((run) => (run.extensions ?? []).length > 0)
              .map((run) => {
                const set = (run.extensions ?? []).toSorted();
                return [set.join(" "), set] as const;
              }),
          ).values(),
        ],
        fastFrames: group.flatMap((run) => {
          const rate = run.measures.frameRate;
          const hz = run.raw?.refreshHz;
          return rate !== undefined && hz !== undefined && rate > hz * 1.02
            ? [`run ${String(run.run)}: ${String(rate)} /s at ${String(hz)} Hz`]
            : [];
        }),
        focus: [
          ...new Set(
            group.map((run) =>
              run.focus === undefined
                ? "unrecorded"
                : `before: ${run.focus.before.join(", ") || "none"}; after: ${run.focus.after.join(", ") || "none"}`,
            ),
          ),
        ].toSorted(),
        focusLogged: group.filter((run) => run.focusLog === true).length,
        gpuContexts: [
          ...new Set(group.flatMap((run) => run.gpuContexts ?? [])),
        ].toSorted(),
        harnessProcesses: [
          ...new Set(group.flatMap((run) => run.harnessProcesses ?? [])),
        ].toSorted(),
        hostWarnings: [
          ...new Set(group.flatMap((run) => run.hostWarnings ?? [])),
        ],
        incomplete: group.filter(
          (run) =>
            run.upTicks === undefined ||
            run.stepTicks === undefined ||
            run.content === undefined ||
            run.browserPages === undefined ||
            run.animations === undefined ||
            run.stalls === undefined ||
            run.hostWarnings === undefined ||
            run.viewports === undefined ||
            run.focus === undefined ||
            run.harness === undefined ||
            !harnessRead(run) ||
            run.harnessProcesses === undefined ||
            run.outputs === undefined ||
            run.gpuFeatures === undefined ||
            run.raw?.framesInASecond === undefined ||
            run.extensionFailures === undefined ||
            run.cpu === undefined ||
            run.processChanges === undefined ||
            run.targetsAfter === undefined ||
            run.policyWatched === undefined ||
            // Domicile's engine build, which a GPU run must show official.
            (run.desktop.startsWith(DOMICILE) && run.engineBuild == null) ||
            (run.samples.some((sample) => sample.host !== undefined) &&
              (!run.otherLoad ||
                // The whole run's stretch, with the speed settings and
                // software at its ends, and every stretch's GPU epoch and
                // runner: without them the night's checks of those
                // couldn't be made.
                run.otherLoad.run?.cpuPolicies === undefined ||
                stretches(run).some(
                  (load) =>
                    load.gpuEpoch === undefined ||
                    load.ownUnit === undefined ||
                    load.nfsdBytes === undefined ||
                    load.nfsdCalls === undefined ||
                    // What crux pauses for a night, a session's part of the
                    // card and its video engines: without them, those gates
                    // would pass unchecked.
                    load.pausedRunning === undefined ||
                    load.sessionsSmPercentSum === undefined ||
                    load.sessionsSmPercentSum === null ||
                    load.othersVideoPercentSum === undefined ||
                    load.thermal === undefined ||
                    load.thermal.start.error !== undefined ||
                    load.thermal.end.error !== undefined ||
                    load.io === undefined ||
                    load.backupImported === undefined,
                ) ||
                run.raw?.gpuBusy === undefined ||
                run.ref === undefined)) ||
            (workloadApps(run.workload).includes("editor") &&
              (run.editorProcesses === undefined ||
                run.extensions === undefined)) ||
            // Whether a launch was timed on its page's last document.
            (workloadApps(run.workload).length > 0 &&
              run.reread === undefined) ||
            // Each app's page work: without it, the spread check can't be
            // made.
            workloadApps(run.workload).some(
              (app) => run.pageWork?.[app]?.TaskDuration === undefined,
            ) ||
            // What Slack's dialogs were closed: without it, nor can that.
            (workloadApps(run.workload).includes("slack") &&
              (run.raw?.slackSignIn?.dialogsClosed === undefined ||
                run.raw.slackDialogsBeforeWindow === undefined)),
        ).length,
        load1: spread(measured.map((m) => m.load1)),
        measures: measureSpreads(group, `${first.desktop}/${first.workload}`),
        offTheCard: group.flatMap(offTheCard),
        otherLoad: group.flatMap((run) => otherLoad(run, baseline)),
        ...processFields(group),
        ...heatFields(group),
        ...hostIoFields(group),
        neighbors: neighborRows(group),
        notQuiet: group.flatMap((run) => {
          const quiet = run.raw?.desktopQuiet;
          return quiet === undefined || quiet.quiet
            ? []
            : [
                `run ${String(run.run)}: ${quiet.cores.toFixed(2)} cores after ${String(quiet.seconds)} s`,
              ];
        }),
        otherRefs: [
          ...new Set(
            group.flatMap((run) =>
              run.ref === undefined || run.ref === "refs/heads/main"
                ? []
                : [run.ref],
            ),
          ),
        ].toSorted(),
        outputs: first.outputs ?? [],
        pageTaskSpread: Object.fromEntries(
          workloadApps(first.workload).flatMap((app) => {
            // A run without it is counted incomplete above.
            const tasks = group.flatMap(
              (run) => run.pageWork?.[app]?.TaskDuration ?? [],
            );
            return tasks.length === 0
              ? []
              : [[app, { max: Math.max(...tasks), min: Math.min(...tasks) }]];
          }),
        ),
        pageWork: Object.fromEntries(
          [
            ...new Set(group.flatMap((run) => Object.keys(run.pageWork ?? {}))),
          ].map((app) => [
            app,
            Object.fromEntries(
              [
                ...new Set(
                  group.flatMap((run) =>
                    Object.keys(run.pageWork?.[app] ?? {}),
                  ),
                ),
              ].map((metric) => [
                metric,
                median(
                  group.flatMap((run) => run.pageWork?.[app]?.[metric] ?? []),
                ),
              ]),
            ),
          ]),
        ),
        peakMib: spread(measured.map((m) => m.peakMib)),
        programs: programMedians(group),
        reducedMotionPages: [
          ...new Set(
            group.flatMap((run) =>
              workloadApps(run.workload).flatMap((app) =>
                run.reducedMotion?.[app] === false
                  ? []
                  : [
                      run.reducedMotion?.[app] === true
                        ? app
                        : `${app} (unrecorded)`,
                    ],
              ),
            ),
          ),
        ].toSorted(),
        renderers: first.renderers ?? {},
        repeatedRuns: new Set(group.map((run) => run.run)).size < group.length,
        reread: group.flatMap((run) =>
          (run.reread ?? []).map((page) => `run ${String(run.run)}: ${page}`),
        ),
        runs: measured.length,
        sessionPssMib: spread(measured.map((m) => m.sessionPssMib)),
        settings: [
          ...new Set(
            group.map((run) =>
              run.settings === undefined
                ? "unrecorded"
                : `${String(run.settings.settleSeconds)} s settle, ${String(run.settings.windowSeconds)} s window, ${String(run.settings.intervalSeconds)} s samples`,
            ),
          ),
        ],
        setupVaries: (
          [
            ["outputs", (run: Run) => run.outputs],
            ["page sizes", (run: Run) => run.viewports],
            ["renderers", (run: Run) => run.renderers],
            ["what pages show", (run: Run) => run.content],
            [
              "editor Node services",
              (run: Run) => nodeServices(run.editorProcesses ?? []),
            ],
            ["browser page states", (run: Run) => run.browserPages],
            // Per run, not the group's most: an app that animated in some
            // runs and not others is other work from run to run.
            ["running animations", (run: Run) => run.animations],
            ["focus", (run: Run) => run.focus],
            [
              "editor helpers",
              (run: Run) => editorHelpers(run.editorProcesses ?? []),
            ],
          ] as const
        ).flatMap(([what, of]) =>
          new Set(group.map((run) => JSON.stringify(of(run) ?? null))).size > 1
            ? [what]
            : [],
        ),
        shown: Object.fromEntries([
          ...Object.entries(first.content ?? {}).map(([app, content]) => [
            app,
            JSON.stringify(content),
          ]),
          ...Object.entries(first.browserPages ?? {}).map(([page, state]) => [
            `browser page ${page}`,
            JSON.stringify(state),
          ]),
        ]),
        slackDialogShapes: (() => {
          // Alike shapes once, with the runs that had them.
          const runsOf = new Map<string, number[]>();
          for (const run of group) {
            for (const shape of new Set(
              (run.raw?.slackDialogShapes ?? []).map((one) =>
                JSON.stringify(one),
              ),
            )) {
              runsOf.set(shape, [...(runsOf.get(shape) ?? []), run.run]);
            }
          }
          return [...runsOf].map(
            ([shape, runs]) => `${shape} (runs ${runs.join(", ")})`,
          );
        })(),
        slackDialogsClosed: (() => {
          const counts = new Map<string, number>();
          for (const run of group) {
            for (const label of new Set([
              ...(run.raw?.slackSignIn?.dialogsClosed ?? []),
              ...(run.raw?.slackDialogsBeforeWindow ?? []),
            ])) {
              counts.set(label, (counts.get(label) ?? 0) + 1);
            }
          }
          return Object.fromEntries([...counts].toSorted());
        })(),
        slowPages: [
          ...new Set(
            group.flatMap((run) =>
              Object.entries(run.raw?.framesInASecond ?? {}).flatMap(
                ([when, counts]) =>
                  Object.entries(counts)
                    .filter(([, frames]) => frames < THROTTLED_FRAMES)
                    .map(
                      ([page, frames]) => `${page} ${when} (${String(frames)})`,
                    ),
              ),
            ),
          ),
        ].toSorted(),
        smSampled: {
          runs: group.filter((run) => run.raw?.gpuBusy !== undefined).length,
          sampled: group.filter((run) => (run.raw?.gpuBusy?.smSamples ?? 0) > 0)
            .length,
        },
        stalls: group.flatMap((run) =>
          (run.stalls ?? []).map((line) => `run ${String(run.run)}: ${line}`),
        ),
        stealWorst: Math.max(0, ...group.map(stealWorst)),
        variantReloads: group.flatMap((run) =>
          (run.variantReloads ?? []).map(
            (page) => `run ${String(run.run)}: ${page}`,
          ),
        ),
        ...restOfHostFields(group, baseline.exact),
        areas: Object.fromEntries(
          [
            ...new Set(
              group.flatMap((run) => Object.keys(run.viewports ?? {})),
            ),
          ].map((app) => [
            app,
            median(
              group.flatMap((run) => {
                const size = run.viewports?.[app];
                return size === undefined ? [] : [size[0] * size[1]];
              }),
            ),
          ]),
        ),
        cpuPolicies: [
          ...new Set(
            group.flatMap((run) =>
              stretches(run).flatMap((load) =>
                load.cpuPolicies === undefined
                  ? []
                  : [load.cpuPolicies.join(" ")],
              ),
            ),
          ),
        ].toSorted(),
        gpuEpochs: [
          ...new Set(
            group.flatMap((run) =>
              stretches(run).flatMap((load) => load.gpuEpoch ?? []),
            ),
          ),
        ].toSorted((a, b) => a - b),
        ownUnits: [
          ...new Set(
            group.flatMap((run) =>
              stretches(run).flatMap((load) => load.ownUnit ?? []),
            ),
          ),
        ].toSorted(),
        stepHarness: Object.fromEntries(
          [
            ...new Set(
              group.flatMap((run) => Object.keys(run.stepHarness ?? {})),
            ),
          ]
            .toSorted()
            .map((step) => [
              step,
              median(
                group.flatMap((run) => {
                  const used = run.stepHarness?.[step];
                  return used === undefined || used.seconds <= 0
                    ? []
                    : [
                        Math.round((used.cpuSeconds / used.seconds) * 1000) /
                          10,
                      ];
                }),
              ),
            ]),
        ),
        unattributed: group.filter(
          (run) =>
            run.workflowRun === undefined ||
            run.attempt === undefined ||
            run.clocksource === undefined,
        ).length,
        viewports: first.viewports ?? {},
        workflowRuns: [
          ...new Set(group.flatMap((run) => run.workflowRun ?? [])),
        ].toSorted((a, b) => a - b),
        ...stealSpread(measured.map((m) => m.stealPercent)),
        ...ownSpread(measured.map((m) => m.sessionOwnMib)),
        ...threadMedians(group),
        usedMib: spread(measured.map((m) => m.usedMib)),
        workload: first.workload,
      };
    })
    .toArray()
    .toSorted(inWorkloadOrder(runs));

/** Each run's lasting processes that started again or ended, and its
 * browsers that didn't watch the managed policy. */
const processFields = (
  group: readonly Run[],
): Pick<
  Row,
  | "ended"
  | "policyUnwatched"
  | "restarted"
  | "serviceRestarts"
  | "targetsAfter"
  | "throttled"
> => {
  const byRun = (lines: (run: Run) => readonly string[]) =>
    group.flatMap((run) =>
      lines(run).map((line) => `run ${String(run.run)}: ${line}`),
    );
  return {
    ended: byRun((run) => run.processChanges?.ended ?? []),
    policyUnwatched: byRun((run) =>
      Object.entries(run.policyWatched ?? {}).flatMap(([port, watched]) =>
        watched ? [] : [port],
      ),
    ),
    restarted: byRun((run) => run.processChanges?.restarted ?? []),
    serviceRestarts: byRun((run) => run.processChanges?.services ?? []),
    targetsAfter: byRun((run) => run.targetsAfter ?? []),
    throttled: byRun((run) =>
      (run.otherLoad
        ? [
            ["the window", run.otherLoad.window] as const,
            ...Object.entries(run.otherLoad.steps),
            ...(run.otherLoad.run === undefined
              ? []
              : [[WHOLE_RUN, run.otherLoad.run] as const]),
          ]
        : []
      ).flatMap(([stretch, load]) => {
        const heat = load.thermal;
        const throttles =
          heat?.start.cpuThrottleCount == null ||
          heat.end.cpuThrottleCount == null
            ? 0
            : heat.end.cpuThrottleCount - heat.start.cpuThrottleCount;
        return throttles > 0
          ? [`${stretch}: ${String(throttles)} throttle events`]
          : [];
      }),
    ),
  };
};

const range = (values: readonly number[]): [number, number] => [
  Math.min(...values),
  Math.max(...values),
];

/** crux's heat and clocks at the window's ends, over the runs that read
 * them; none if no run did. */
const heatFields = (group: readonly Run[]): Pick<Row, "heat"> => {
  const ends = group.flatMap((run) => {
    const heat = run.otherLoad?.window.thermal;
    return heat === undefined ? [] : [heat.start, heat.end];
  });
  const gpus = ends.flatMap((end) => end.gpus);
  const numbers = (values: readonly string[]) =>
    values.map(Number).filter((value) => Number.isFinite(value));
  const gpuC = numbers(gpus.map((gpu) => gpu.gpuTempC));
  const smMhz = numbers(gpus.map((gpu) => gpu.smClockMhz));
  const cpuC = ends.flatMap((end) => end.cpuPackageC.map(Math.round));
  return ends.length === 0 ||
    gpuC.length === 0 ||
    smMhz.length === 0 ||
    cpuC.length === 0
    ? {}
    : {
        heat: {
          cpuC: range(cpuC),
          gpuC: range(gpuC),
          pstates: [...new Set(gpus.map((gpu) => gpu.pstate))].toSorted(),
          smMhz: range(smMhz),
        },
      };
};

const SECTOR_BYTES = 512;

/** What crux's disks, network and ARC did over the window, each the
 * median of the runs that read it; none if no run did. */
const hostIoFields = (group: readonly Run[]): Pick<Row, "hostIo"> => {
  const io = group.flatMap((run) => run.otherLoad?.window.io ?? []);
  const sectors = (key: "readSectors" | "writtenSectors") =>
    median(
      io.map((each) =>
        Object.values(each.pools).reduce((sum, pool) => sum + pool[key], 0),
      ),
    );
  const mibOf = (bytes: number) => Math.round((bytes / 2 ** 20) * 10) / 10;
  const arc = (key: "arcHits" | "arcMisses") => {
    const read = io.flatMap((each) => each[key] ?? []);
    return read.length === io.length ? median(read) : undefined;
  };
  return io.length === 0
    ? {}
    : {
        hostIo: {
          arcHits: arc("arcHits"),
          arcMisses: arc("arcMisses"),
          cardMib: mibOf(median(io.map((each) => each.netCardBytes))),
          readMib: mibOf(sectors("readSectors") * SECTOR_BYTES),
          wireguardMib: mibOf(median(io.map((each) => each.wireguardBytes))),
          writtenMib: mibOf(sectors("writtenSectors") * SECTOR_BYTES),
        },
      };
};

/** A page's visibilities over a launch, in order; null if unwatched. */
const visibilities = (shown: readonly string[] | null): string =>
  shown === null ? "unwatched" : shown.join(", then ");

/** What each app already open did while a later one launched, across a
 * group's runs. */
const neighborRows = (group: readonly Run[]): Row["neighbors"] =>
  [
    ...Map.groupBy(
      group.flatMap((run) =>
        Object.entries(run.raw?.launchNeighbors ?? {}).flatMap(
          ([launch, apps]) =>
            Object.entries(apps).map(([app, did]) => ({ app, did, launch })),
        ),
      ),
      ({ app, launch }) => `${launch}\0${app}`,
    ).values(),
  ].flatMap((seen) => {
    const [first] = seen;
    const frames = seen.flatMap(({ did }) => did?.framesAfter ?? []);
    return first === undefined
      ? []
      : [
          {
            app: first.app,
            ...(frames.length === 0 ? {} : { frames: range(frames) }),
            launch: first.launch,
            shown: [
              ...new Set(
                seen.map(({ did }) =>
                  did === null ? "page not found" : visibilities(did.shown),
                ),
              ),
            ].join("; "),
          },
        ];
  });

/**
 * Rows by desktop in the order `runs` first names them, and each desktop's
 * workloads in workloadsOf's order, which adds apps step by step: rest, web,
 * then chat, then the editor.
 */
const inWorkloadOrder = (runs: readonly Run[]) => {
  const desktops = [...new Set(runs.map((run) => run.desktop))];
  const rank = (row: { desktop: string; workload: string }) => {
    const order = workloadsOf(row.desktop);
    const at = order.indexOf(row.workload);
    return [desktops.indexOf(row.desktop), at === -1 ? order.length : at];
  };
  return (
    a: { desktop: string; workload: string },
    b: { desktop: string; workload: string },
  ): number => {
    const [desktopA = 0, workloadA = 0] = rank(a);
    const [desktopB = 0, workloadB = 0] = rank(b);
    return desktopA - desktopB || workloadA - workloadB;
  };
};

/** Whether two runs' ranges share any value: then they don't tell apart. */
const overlaps = (a: Spread, b: Spread): boolean =>
  a.min <= b.max && b.min <= a.max;

/**
 * Whether a cell differs from Domicile's by more than chance and noise: at
 * least ENOUGH_RUNS runs each (two alike desktops' ranges then miss each
 * other 2 / C(2n, n) of the time, under 1%), ranges that don't meet, and
 * medians further apart than the wider of the two ranges, so the gap is
 * bigger than the measure's own run-to-run spread. Anything less is no
 * difference, whichever median is lower.
 */
export const significant = (a: Spread, b: Spread): boolean =>
  a.runs >= ENOUGH_RUNS &&
  b.runs >= ENOUGH_RUNS &&
  !overlaps(a, b) &&
  // Each run's value was rounded, so each range may be up to a rounding
  // step narrower than the runs' own: the ranges must stay apart, and the
  // gap past the wider range, by more than one step.
  Math.max(a.min - b.max, b.min - a.max) > roundingStep(a, b) &&
  Math.abs(a.median - b.median) >
    Math.max(a.max - a.min, b.max - b.min) + roundingStep(a, b) &&
  // A floor for ranges of no width.
  Math.abs(a.median - b.median) >
    MIN_GAP * Math.max(Math.abs(a.median), Math.abs(b.median));

/** The finest rounding step either spread's figures show: 1 for whole
 * numbers, 0.1 for tenths and so on (a coarser guess when every figure
 * happens to be whole, which only makes a call harder). */
const roundingStep = (a: Spread, b: Spread): number =>
  10 **
  -Math.max(
    0,
    ...[a.min, a.max, b.min, b.max].map(
      // At most 6 places: a figure's float noise isn't a finer step.
      // Not the median: of an even count it's a mean, finer than any run.
      (value) => Math.min(6, (String(value).split(".")[1] ?? "").length),
    ),
  );

/** The smallest gap called, as a fraction of the larger median. */
const MIN_GAP = 0.01;

/** One table's cells compared with Domicile's in one count: how many, and
 * in how many Domicile came out ahead or behind (≠). */
type TableCount = {
  ahead: number;
  apart: Apart;
  behind: number;
  made: number;
  title: string;
};

/** The cells compared with Domicile's, a count per table and per kind:
 * measures that lean toward Domicile by design (its warm engine, its own
 * keyboard reading, the other browsers' fetches of what its engine has
 * built in) and drawing on the card, which virgl leans toward Domicile (one
 * GL client against several), each kept apart. */
type Tally = {
  tables: TableCount[];
  /** Cells whose gap the smaller page explains (≈†). */
  smallerMarked: number;
};

/** Which count a table's cells go in. */
type Apart = "byDesign" | "virgl" | undefined;

/** One cell compared: into its table's count of its kind. */
const count = (
  tally: Tally,
  title: string,
  apart: Apart,
  called: boolean,
  domicileAhead: boolean,
): void => {
  const found = tally.tables.find(
    (table) => table.title === title && table.apart === apart,
  );
  const entry = found ?? { ahead: 0, apart, behind: 0, made: 0, title };
  if (found === undefined) {
    tally.tables.push(entry);
  }
  entry.made += 1;
  if (called) {
    entry.ahead += domicileAhead ? 1 : 0;
    entry.behind += domicileAhead ? 0 : 1;
  }
};

/** The headline: each table's count, what chance alone would show, and
 * the counts kept apart. Never one sum: the memory tables read overlapping
 * memory, and a desktop's workloads share its turn of the night. */
const headline = (tally: Tally, rows: readonly Row[]): string[] => {
  const fewest = Math.min(...rows.map((row) => row.runs));
  const lines = (apart: Apart) =>
    tally.tables
      .filter((table) => table.apart === apart)
      .map(
        (table) =>
          `- ${table.title}: Domicile ahead in ${String(table.ahead)}, behind in ${String(table.behind)}, of ${String(table.made)}.`,
      );
  const block = (intro: string, apart: Apart) =>
    lines(apart).length === 0 ? [] : [[intro, "", ...lines(apart)].join("\n")];
  return [
    ...block(
      "Cells that differ from Domicile's (≠), by table: in how many Domicile came out ahead and behind, of the cells compared. Each table is its own count, never summed: the memory tables read overlapping memory, so one gap shows in several.",
      undefined,
    ),
    fewest < ENOUGH_RUNS
      ? `With fewer than ${String(ENOUGH_RUNS)} runs, none can be called.`
      : `Alike desktops' ranges would miss each other in about 1 cell in ${String(Math.round(1 / chanceOfGap(fewest)))} by chance alone at these run counts, before the noise rule. A desktop's workloads share its turn of the night (one after another, the same hour), so its cells aren't separate evidence either: one night's ≠ is weak evidence. What the README's claim rule asks for is one cell's ≠, the same way, on every night since the claim's start: a pattern across nights.`,
    ...(lines(undefined).length === 0
      ? []
      : [
          "The cells counted in those tables lean toward Domicile too, by what each table's note lists (its engine's profile-guided optimization, no crash handler in its Electron host, what its engine has built in, one network stack, no graphics driver in its compositor, errors-only logging): where Domicile came out ahead, part of the gap may be those.",
        ]),
    ...block(
      "Not counted there, as they lean toward Domicile by design (its engine is already running; it reads the keyboard itself; other desktops' browsers fetch what its engine has built in; its apps share its engine), as their notes say:",
      "byDesign",
    ),
    ...block(
      `Nor, on a GPU run, the cells of drawing on the card, where virgl leans toward Domicile: ${VIRGL_LEAN}`,
      "virgl",
    ),
    ...(tally.smallerMarked > 0
      ? [
          `${String(tally.smallerMarked)} cells' ranges differ but the smaller page may explain the gap (≈†): neither called nor counted as differing.`,
        ]
      : []),
  ];
};

/** A measure's count, from its flags. */
const apartOf = (byDesign?: true, virgl?: true): Apart => {
  if (byDesign === true) {
    return "byDesign";
  }
  return virgl === true ? "virgl" : undefined;
};

/** The desktop every other is compared against. */
const DOMICILE = "domicile";

/** The median over the runs, then its range. */
const ranged = (value: Spread, unit: string): string =>
  `${String(value.median)}${unit} (${String(value.min)}–${String(value.max)})`;

/**
 * One measure as a table: a row per desktop, a column per workload, each
 * cell the median over the runs and its range. A cell that differs
 * significantly from Domicile's in the same workload (`significant`) is
 * marked ≠; every other
 * one is marked ≈: no difference called. A group with fewer runs than were
 * asked for (or than the most any group has) says how many it stands on.
 */
const table = (
  rows: readonly Row[],
  title: string,
  value: (row: Row) => Spread | undefined,
  unit: string,
  note?: string,
  expected?: number,
  tally?: Tally,
  harness?: (row: Row) => number | undefined,
  compare = true,
  higherIsBetter = false,
  apart: Apart = undefined,
  // Whether the measure grows with the area drawn: only then does a
  // smaller page explain a gap (†). `true` for all the pages together, an
  // app's name for that app's page alone.
  areaScaled: boolean | string = true,
): string => {
  const desktops = [...new Set(rows.map((row) => row.desktop))];
  let smallerMarked = false;
  const workloads = [...new Set(rows.map((row) => row.workload))];
  const most = expected ?? Math.max(...rows.map((row) => row.runs));
  const find = (desktop: string, workload: string) =>
    rows.find((r) => r.desktop === desktop && r.workload === workload);
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  const cell = (desktop: string, workload: string): string => {
    const row = find(desktop, workload);
    const spread = row === undefined ? undefined : value(row);
    if (row === undefined || spread === undefined) {
      return "–";
    }
    const domicile = find(DOMICILE, workload);
    const against = domicile === undefined ? undefined : value(domicile);
    let same = "";
    // The console is the VM's own cost, a baseline, not a desktop to beat.
    if (
      compare &&
      desktop !== DOMICILE &&
      desktop !== "console" &&
      against !== undefined &&
      domicile !== undefined
    ) {
      // The harness's own cost differs a little between desktops (the
      // sampler's walk, the root parents of the apps' commands): a gap is
      // only called past that difference too.
      const offset =
        harness === undefined
          ? 0
          : Math.abs((harness(row) ?? 0) - (harness(domicile) ?? 0));
      const differs =
        significant(spread, against) &&
        Math.abs(spread.median - against.median) - offset >
          Math.max(spread.max - spread.min, against.max - against.min) +
            roundingStep(spread, against);
      // Which of the two came out ahead: lower, or higher where that's
      // better.
      const domicileAhead = higherIsBetter === against.median > spread.median;
      // A gap beside pages of different sizes isn't called when the desktop
      // with the smaller page came out ahead by no more than its smaller
      // page explains: its median, scaled as if it had drawn the other's
      // area, is no longer ahead. One that came out behind with less to
      // draw is still called.
      const [ahead, behind] = domicileAhead ? [domicile, row] : [row, domicile];
      const aheadMedian = domicileAhead ? against.median : spread.median;
      const behindMedian = domicileAhead ? spread.median : against.median;
      const ratio = areaRatio(ahead, behind, areaScaled);
      const scaled = higherIsBetter ? aheadMedian * ratio : aheadMedian / ratio;
      const smaller =
        areaScaled !== false &&
        differs &&
        ratio < 1 - SMALLER_PAGE &&
        (higherIsBetter ? scaled <= behindMedian : scaled >= behindMedian);
      smallerMarked ||= smaller;
      same = " ≈";
      if (smaller) {
        same = " ≈†";
      } else if (differs) {
        same = " ≠";
      }
      if (tally !== undefined) {
        tally.smallerMarked += smaller ? 1 : 0;
        // Drawn by virgl only on a GPU run, which reads the host.
        const drawnByVirgl =
          apart === "virgl" &&
          row.host !== undefined &&
          domicile.host !== undefined;
        count(
          tally,
          title,
          apart === "byDesign" || drawnByVirgl ? apart : undefined,
          differs && !smaller,
          domicileAhead,
        );
      }
    }
    const short =
      spread.runs < most
        ? ` [${String(spread.runs)} of ${String(most)} runs]`
        : "";
    return `${ranged(spread, unit)}${same}${short}`;
  };
  return [
    `### ${title}`,
    "",
    line(["Desktop", ...workloads]),
    line(["---", ...workloads.map(() => "---")]),
    ...desktops.map((desktop) =>
      line([desktop, ...workloads.map((workload) => cell(desktop, workload))]),
    ),
    ...(note === undefined ? [] : ["", note]),
    ...(smallerMarked
      ? [
          "",
          `†: the ranges differ, but the desktop that came out ahead had a smaller page (by more than ${String(SMALLER_PAGE * 100)}%, its median area over the runs) in that workload, and its median scaled to the other's area is no longer ahead: the smaller page may explain the gap, so no difference is called.`,
        ]
      : []),
  ].join("\n");
};

/** What the rest of crux did over each window. */
const restOfHost = (rows: readonly Row[]): string[] => {
  const exact = rows.some((row) => row.restOfHostExact === true);
  const lines = rows.flatMap((row) =>
    row.restOfHost === undefined
      ? []
      : [
          `| ${row.desktop} | ${row.workload} | ${String(row.restOfHost)}% | ${row.restOfHostRange === undefined ? "" : `${String(row.restOfHostRange[0])}–${String(row.restOfHostRange[1])}%`} | ${row.othersGpu === null || row.othersGpu === undefined ? "unrecorded" : `${String(row.othersGpu)}%`} | ${row.othersVideo === null || row.othersVideo === undefined ? "unrecorded" : `${String(row.othersVideo)}%`} |`,
        ],
  );
  return lines.length === 0
    ? []
    : [
        [
          "### The rest of crux",
          "",
          [
            "What else crux did over each window, as measured beside each desktop: its CPU outside this runner's service (the kernel's own threads, including those that write the VM's disk; the GPU sampler; crux's always-on services, such as its home automation), and the card's use by anything but the runners, on its shader cores and on its video engines. crux's camera recorder, its busiest service and the usual user of those video engines, is stopped for the night, as are its file sync (Syncthing) and photo library (Immich); a stretch where any of them ran isn't published, so the card's other use should read about 0.",
            `Its CPU (${exact ? "by the scheduler's exact run time, with interrupts" : "by /proc/stat's ticks"}) is held to ${String(REST_OF_HOST_EXTRA * 100)}% of a core plus ${String(REST_OF_HOST_SECONDS)} s past its median over the night's windows, over each window, or the night isn't published: kernel threads work in no service, so a backup's \`zfs send\` shows only here. Not over the launches or the whole run, where they mostly write the desktop's own disk.${exact ? ` A window whose CPU by /proc/stat's ticks went past the same allowance over the night's median by ticks (capped at ${String(REST_OF_HOST_CEILING * 100)}% of a core), and above its run time, is held too: the ticks' excess must be mostly user mode outside every service, and this runner's wait for a CPU within ${String(OWN_WAIT_FACTOR)} times its desktop and workload's median over windows within the tick gate, plus ${String(OWN_WAIT_SECONDS)} s.` : ""}`,
            `Held to ${String(OTHER_CPU * 100)}% of a core plus ${String(OTHER_CPU_SECONDS)} s over any stretch, or the night isn't published: each other runner (held for the night, and on the card not at all); the Nix daemon, every other service but the always-on ones (crux's timers' jobs among them) and those that came and went, together.`,
            `Also held: sessions on crux to ${String(USER_CPU * 100)}% of a core plus ${String(USER_CPU_SECONDS)} s; the always-on services to ${String(ALWAYS_ON_EXTRA * 100)}% of a core past their median over the night, and the rest of the card to ${String(OTHERS_GPU_EXTRA)} points past its; each median capped at ${String((exact ? REST_OF_HOST_CEILING_EXACT : REST_OF_HOST_CEILING) * 100)}% of a core for the rest of crux, ${String(ALWAYS_ON_CEILING * 100)}% for the always-on services and ${String(OTHERS_GPU_CEILING)}% busy for the rest of the card; and no pool scrubbed, resilvered or trimmed.`,
            "Medians, and each desktop's lowest and highest run: a desktop measured beside more of the rest than another shows here.",
          ].join(" "),
          "",
          "| Desktop | Workload | CPU (% of one core) | Lowest–highest run | Rest of the card: shaders (% busy) | Rest of the card: video engines (% busy) |",
          "| --- | --- | --- | --- | --- | --- |",
          ...lines,
        ].join("\n"),
      ];
};

/** The test harness's own cost on each desktop: taken out of the guest's
 * CPU, and in every other whole-VM figure, where a difference is only
 * called past it. */
const harnessCost = (rows: readonly Row[]): string[] => {
  const lines = rows.flatMap((row) =>
    row.harness === undefined
      ? []
      : [
          `| ${row.desktop} | ${row.workload} | ${String(row.harness.cpuPercent)}% | ${String(row.harness.pssMib)} MiB | ${row.harnessProcesses.join(", ")} |`,
        ],
  );
  const steps = rows.flatMap((row) =>
    Object.entries(row.stepHarness).map(
      ([step, percent]) =>
        `| ${row.desktop} | ${row.workload} | ${step} | ${String(percent)}% |`,
    ),
  );
  return lines.length === 0
    ? []
    : [
        [
          "### The test harness's own cost",
          "",
          "The sampler, the page-work readers and the root parents of the apps' commands, over the window (medians). Its CPU as each sample read it is taken out of the guest's CPU table run by run (the CPU here is read over the window's ends, so it differs slightly); what it slows in the processes it reads stays in theirs. It stays in every other whole-VM figure. In the memory in use, peak memory and QEMU's CPU tables a difference is only called past the two desktops' difference here. Memory growth isn't offset by it: its memory is there from the window's start to its end, so it mostly cancels out of a growth, and what it grows by stays in.",
          "",
          "| Desktop | Workload | CPU (% of one core) | Memory (PSS) | Programs in its cgroup |",
          "| --- | --- | --- | --- | --- |",
          ...lines,
          ...(steps.length === 0
            ? []
            : [
                "",
                "Its CPU over each timed step (each app's launch, the smoothness and key tests), medians: mostly its polling DevTools clients, which look more often at a launch that takes longer. It runs in the VM beside the app, so it is in each launch time. Each launch step ends at the last time read off its pages (the browser's split on Domicile is inside its clock; the editor's split comes after the step, on Domicile only); the smoothness and key step ends when its test does.",
                "",
                "| Desktop | Workload | Step | CPU (% of one core) |",
                "| --- | --- | --- | --- |",
                ...steps,
              ]),
        ].join("\n"),
      ];
};

/** How much smaller the page of the desktop that came out ahead may be
 * before its smaller page may explain a gap (†). */
const SMALLER_PAGE = 0.02;

/** `one`'s median page area as a share of `other`'s, capped at 1: that
 * app's page alone when `app` names one, otherwise every app's both rows
 * show, summed (what the whole desktop draws). */
const areaRatio = (one: Row, other: Row, app: boolean | string): number => {
  const theirs = new Map(Object.entries(other.areas));
  const shared = Object.entries(one.areas).filter(
    ([name]) =>
      (typeof app !== "string" || name === app) && (theirs.get(name) ?? 0) > 0,
  );
  const mine = shared.reduce((sum, [, area]) => sum + area, 0);
  const others = shared.reduce(
    (sum, [name]) => sum + (theirs.get(name) ?? 0),
    0,
  );
  return others > 0 ? Math.min(1, mine / others) : 1;
};

/** Each group's biggest programs, a table per desktop and workload. */
const programTables = (rows: readonly Row[]): string =>
  [
    "### Biggest programs (PSS, each program's median over the runs; a run where it wasn't among the biggest counts as none)",
    ...rows.map((row) =>
      [
        "",
        `#### ${row.desktop}, ${row.workload}`,
        "",
        "| Program | Memory |",
        "| --- | --- |",
        ...row.programs.map((p) => `| ${p.name} | ${String(p.mib)} MiB |`),
      ].join("\n"),
    ),
  ].join("\n");

/** Each group's busiest threads, a table per desktop and workload. */
const threadTables = (rows: readonly Row[]): string[] => {
  const read = rows.flatMap((row) =>
    row.threads === undefined ? [] : [{ ...row, threads: row.threads }],
  );
  return read.length === 0
    ? []
    : [
        [
          "### Busiest threads (% of one core, each thread's median over the runs; a run where it wasn't among the busiest counts as none)",
          ...read.map((row) =>
            [
              "",
              `#### ${row.desktop}, ${row.workload}`,
              "",
              "| Thread | CPU |",
              "| --- | --- |",
              ...row.threads.map(
                (t) => `| ${t.name} | ${String(t.cpuPercent)}% |`,
              ),
            ].join("\n"),
          ),
        ].join("\n"),
      ];
};

/** A table per once-per-run measure any row took, in `MEASURES` order. */
const measureTables = (
  rows: readonly Row[],
  expected?: number,
  tally?: Tally,
): string[] => {
  const taken = new Set(rows.flatMap((row) => Object.keys(row.measures)));
  const unknown = [...taken].filter((name) => MEASURES[name] === undefined);
  if (unknown.length > 0) {
    throw new Error(`no title for measures ${unknown.join(", ")}`);
  }
  return Object.entries(MEASURES)
    .filter(([name]) => taken.has(name))
    .map(
      ([
        name,
        {
          areaScaled,
          byDesign,
          compare,
          higherIsBetter,
          note,
          title,
          unit,
          virgl,
        },
      ]) =>
        table(
          rows,
          title,
          (row) => row.measures[name],
          unit,
          note,
          expected,
          tally,
          undefined,
          compare ?? true,
          higherIsBetter ?? false,
          apartOf(byDesign, virgl),
          areaScaled ?? false,
        ),
    );
};

/**
 * What each group ran on and how it was laid out: the CPU, the outputs'
 * modes and each app's page size. Runs on different CPUs are flagged: CPU,
 * launch and frame times compare only on the same CPU.
 */
const hardware = (rows: readonly Row[]): string => {
  const cpus = new Set(rows.flatMap((row) => row.cpus));
  return [
    "### What each ran on",
    ...(cpus.size > 1
      ? [
          "",
          `**The runs ran on ${String(cpus.size)} different CPUs.** Compare CPU, launch and frame times only between desktops on the same CPU.`,
        ]
      : []),
    "",
    "| Desktop | Workload | CPU | Programs | Browsers | WebGL | Off the card | Outputs | Page sizes | Keyboard |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      (row) =>
        `| ${row.desktop} | ${row.workload} | ${row.cpus.join("; ") || "–"} | ${
          [
            ...row.binaries,
            ...row.engineBuilds.map((build) => `engine build: ${build}`),
          ].join(", ") || "–"
        } | ${
          Object.entries(row.browsers)
            .map(([app, browser]) => `${app}: ${browser}`)
            .join("; ") || "–"
        } | ${
          Object.entries(row.renderers)
            .map(([app, renderer]) => `${app}: ${renderer}`)
            .join("; ") || "–"
        } | ${row.offTheCard.join("; ") || "–"} | ${row.outputs.join("; ") || "–"} | ${
          Object.entries(row.viewports)
            .map(
              ([app, [width, height, ratio]]) =>
                `${app} ${String(width)}x${String(height)}${ratio === undefined ? "" : ` @${String(ratio)}x`}`,
            )
            .join(", ") || "–"
        } | ${row.focus.join("; ") || "–"} |`,
    ),
  ].join("\n");
};

/**
 * The editor's activated extensions: the same on every desktop, or one
 * desktop's editor did less work than another's. Flagged in bold if not.
 */
const editorExtensions = (rows: readonly Row[]): string[] => {
  const sets = new Map(
    rows.flatMap((row) =>
      row.extensionSets.map((set) => [set.join(" "), { row, set }] as const),
    ),
  );
  if (sets.size <= 1) {
    return [];
  }
  return [
    [
      "### Editor extensions differ",
      "",
      "**VSCodium activated different extensions on different runs, so the editor did different work.**",
      "",
      ...[...sets.values()].map(
        ({ row, set }) =>
          `- ${row.desktop}, ${row.workload}: ${set.join(", ")}`,
      ),
    ].join("\n"),
  ];
};

/**
 * The workloads `bin/run.sh` runs on `desktop`: keep the two alike.
 */
export const workloadsOf = (desktop: string): readonly string[] => {
  switch (desktop) {
    case "console":
      return ["rest"];
    case "domicile-overview":
      return ["overview"];
    default:
      return ["rest", "web", "chat-and-web", "chat-web-and-editor"];
  }
};

/**
 * What a GPU run did off the card, by run: a process that draws the desktop
 * with no 3D context on it, an app's browser feature not `enabled`, or no
 * record of either where there should be one.
 */
const offTheCard = (run: Run): string[] => {
  if (run.hostTicksPerSecond === undefined) {
    return [];
  }
  const which = `run ${String(run.run)}`;
  const apps = workloadApps(run.workload);
  return [
    ...(run.drawnOnCard === undefined && run.desktop !== "console"
      ? [`${which}: no record of what drew the desktop`]
      : Object.entries(run.drawnOnCard ?? {})
          .filter(([, on]) => !on)
          .map(([drawer]) => `${which}: ${drawer} made no 3D context`)),
    ...apps
      .filter((app) => run.gpuFeatures?.[app] === undefined)
      .map((app) => `${which}: no record of what ${app} drew with`),
    ...Object.entries(run.gpuFeatures ?? {}).flatMap(([app, features]) =>
      Object.entries(features)
        .filter(([, state]) => !state.startsWith("enabled"))
        .map(([feature, state]) => `${which}: ${app} ${feature} ${state}`),
    ),
  ];
};

/** The apps vm/benchmark.py's WORKLOADS runs in `workload`: keep alike. */
const workloadApps = (workload: string): readonly string[] =>
  ({
    "chat-and-web": ["slack", "browser"],
    "chat-web-and-editor": ["slack", "browser", "editor"],
    web: ["browser"],
  })[workload] ?? [];

/**
 * How far apart (seconds of task time over the window) one app's page may
 * be across a group's runs: on nights 70–76 every app's spread was
 * at most 0.1 s; on the 12-17 night Slack's, with its server's upsell
 * dialog open in some runs, 92–103 s. Seconds of the window, as the page
 * work is scaled.
 */
const PAGE_TASK_SPREAD_SECONDS = 5;

/** The key presses the run makes: vm/benchmark.py's KEYS. */
const KEYS = 20;

/**
 * The language servers and other helpers an editor's extensions started,
 * by script, from `editorProcesses`: the same on every desktop, or one
 * editor did less work. The runtimes' own processes (Electron's, the engine's Node's)
 * differ by design and aren't compared.
 */
export const editorHelpers = (listed: readonly string[]): string[] =>
  // Every one, not each kind once: VSCodium runs two tsservers (syntax and
  // semantic), and one missing is less work.
  listed
    .flatMap((line) => {
      const script = line.split(" ")[1];
      return script !== undefined && /server|installer/i.test(script)
        ? [script]
        : [];
    })
    .toSorted();

/**
 * The editor's processes on each desktop, in its first run: its extension
 * host and every helper an extension started, which a reader can compare
 * (Domicile's on its engine's Node, the others' on their Electron's).
 */
const editorProcesses = (rows: readonly Row[]): string[] => {
  const listed = rows.filter((row) => row.editorProcesses.length > 0);
  return listed.length === 0
    ? []
    : [
        [
          "### The editor's processes",
          "",
          ...listed.map(
            (row) =>
              `- ${row.desktop}, ${row.workload}: ${row.editorProcesses.join(", ")}`,
          ),
        ].join("\n"),
      ];
};

/**
 * What each app's shown page did over the window on each desktop: the same
 * page doing less on one desktop would show here. Live pages differ from
 * run to run, so this is tabled, not gated.
 */
const pageWork = (rows: readonly Row[]): string[] => {
  const lines = rows.flatMap((row) =>
    Object.entries(row.pageWork).map(
      ([app, work]) =>
        `| ${row.desktop} | ${row.workload} | ${app} | ${(work.TaskDuration ?? 0).toFixed(1)} | ${(work.ScriptDuration ?? 0).toFixed(1)} | ${(work.LayoutDuration ?? 0).toFixed(2)} | ${(work.RecalcStyleDuration ?? 0).toFixed(2)} | ${String(Math.round(work.LayoutCount ?? 0))} | ${String(Math.round(work.RecalcStyleCount ?? 0))} |`,
    ),
  );
  return lines.length === 0
    ? []
    : [
        [
          "### What each page did over the window",
          "",
          "Medians over each group's runs that read it, from DevTools' Performance metrics, read by one DevTools session per page held across the window on every desktop, scaled to 300 seconds. Seconds of the page's own work; live pages vary between runs. " +
            DOMICILE_LEANS,
          "",
          "| Desktop | Workload | App | Task (s) | Script (s) | Layout (s) | Style (s) | Layouts | Style recalcs |",
          "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
          ...lines,
        ].join("\n"),
      ];
};

/** Every stall, restart or crash line, by desktop and workload. */
const stalls = (rows: readonly Row[]): string[] => {
  const said = rows.flatMap((row) =>
    row.stalls.map((line) => `- ${row.desktop}, ${row.workload}, ${line}`),
  );
  return said.length === 0
    ? []
    : [["### Stalls and restarts", "", ...said].join("\n")];
};

/** Fewer runs than this, and a gap between two ranges can be chance. */
const ENOUGH_RUNS = 5;

/** How far an app's page area may be from Domicile's, as a fraction. */
const PAGE_AREA_SPREAD = 0.15;

/**
 * Where the groups differ in what they were set up to do, by workload:
 * focus, pixel ratio, or an app's page area beyond `PAGE_AREA_SPREAD` of
 * Domicile's.
 */
const setupDifferences = (rows: readonly Row[]): string[] =>
  [...new Set(rows.map((row) => row.workload))].flatMap((workload) => {
    const group = rows.filter((row) => row.workload === workload);
    const focus = new Set(group.map((row) => row.focus.join("; ")));
    const ratios = new Set(
      group.flatMap((row) =>
        Object.values(row.viewports).map((size) => String(size[2] ?? 1)),
      ),
    );
    const outputs = new Set(
      group
        .filter((row) => row.outputs.length > 0)
        .map((row) => row.outputs.join("; ")),
    );
    const domicile = group.find((row) => row.desktop === DOMICILE);
    const areas = group.flatMap((row) =>
      Object.entries(row.viewports).flatMap(([app, [width, height]]) => {
        const theirs = domicile?.viewports[app];
        if (theirs === undefined || row === domicile) {
          return [];
        }
        const off = (width * height) / (theirs[0] * theirs[1]) - 1;
        return Math.abs(off) > PAGE_AREA_SPREAD
          ? [
              `${row.desktop}'s ${app} ${off > 0 ? "+" : ""}${String(Math.round(off * 100))}%`,
            ]
          : [];
      }),
    );
    return [
      ...(focus.size > 1
        ? [
            `in ${workload}, different apps had the keyboard on different desktops`,
          ]
        : []),
      ...(outputs.size > 1
        ? [
            `in ${workload}, the desktops drove different output modes (${[...outputs].join(" / ")})`,
          ]
        : []),
      ...(ratios.size > 1
        ? [
            `in ${workload}, pages had different pixel ratios (${[...ratios].join(", ")})`,
          ]
        : []),
      ...(areas.length > 0
        ? [
            `in ${workload}, pages' areas differ from Domicile's by more than ${String(PAGE_AREA_SPREAD * 100)}% (${areas.join(", ")})`,
          ]
        : []),
    ];
  });

/**
 * Each app's page area against Domicile's in the same workload, signed, and
 * which way they lean when every other desktop's is bigger or every one
 * smaller: a smaller page is less to raster and composite.
 */
const pageAreas = (rows: readonly Row[]): string[] => {
  const lines = rows.flatMap((row) => {
    const domicile = rows.find(
      (other) => other.desktop === DOMICILE && other.workload === row.workload,
    );
    return row === domicile || domicile === undefined
      ? []
      : Object.entries(row.viewports).flatMap(([app, [width, height]]) => {
          const theirs = domicile.viewports[app];
          return theirs === undefined
            ? []
            : [
                {
                  app,
                  line: `- ${row.desktop}, ${row.workload}, ${app}: ${String(Math.round(((width * height) / (theirs[0] * theirs[1]) - 1) * 1000) / 10)}%`,
                  off: (width * height) / (theirs[0] * theirs[1]) - 1,
                  workload: row.workload,
                },
              ];
        });
  });
  if (lines.length === 0) {
    return [];
  }
  // By app and workload: a page smaller on Domicile than on every other
  // desktop is less for it to draw, whatever the other apps do.
  const smaller = [
    ...new Set(lines.map(({ app, workload }) => `${workload} ${app}`)),
  ].filter((key) => {
    const same = lines.filter(
      ({ app, workload }) => `${workload} ${app}` === key,
    );
    return same.every(({ off }) => off > 0);
  });
  return [
    [
      "### Page area against Domicile's",
      "",
      ...(smaller.length > 0
        ? [
            `**Domicile's page is smaller than every other desktop's, so less for it to draw, in: ${smaller.join(", ")}.**`,
            "",
          ]
        : []),
      ...lines.map(({ line }) => line),
    ].join("\n"),
  ];
};

/** The timings every run must have: settle, window and sample interval. */
const STANDARD_SETTINGS = "120 s settle, 300 s window, 10 s samples";

/** How many Node services an editor's processes hold: Electron's
 * utility processes elsewhere, Domicile's forked utility processes. */
const nodeServices = (listed: readonly string[]): number =>
  listed.filter(
    (line) =>
      line.includes("[node.mojom.NodeService]") ||
      line.includes(" node-service:"),
  ).length;

/** The most CPU another runner or the Nix daemon may use over a stretch of
 * a run, as a share of one core, on top of OTHER_CPU_SECONDS: an idle
 * runner's listener, and a held runner's job polling GitHub once a
 * minute, use less. */
const OTHER_CPU = 0.02;
const OTHER_CPU_SECONDS = 0.5;
/** The same for everyone's sessions and user services on crux together:
 * a person working there (a build, a browser) is far past it, idle user
 * services aren't. */
const USER_CPU = 0.1;
/** How far past their night's median crux's always-on services may go over
 * a stretch, as a share of one core. */
const ALWAYS_ON_EXTRA = 0.05;
/** How far past its night's median the rest of crux's CPU may go over a
 * stretch, as a share of one core, on top of REST_OF_HOST_SECONDS: on the
 * 12-26 night the desktops' medians sat within 4 points of each other
 * (16–20%), their own disk writes among it, where a backup's kernel threads
 * ran at 60–90%. */
const REST_OF_HOST_EXTRA = 0.1;
const REST_OF_HOST_SECONDS = 1;
/** The most a night's usual may be, however busy the night: a night busy
 * throughout is itself the burst. On the 12-26 night the rest of crux ran at
 * 16–20% of a core, its always-on services within that, and the rest of the
 * card read 0 with the cameras stopped; on the 12-14 night, before Immich
 * paused for nights, the always-on services' median was 111%. */
const REST_OF_HOST_CEILING = 0.3;
/** The same by exact run time, which reads higher than the ticks in quiet
 * windows (the 12-30 runs: 28–31% of a core where the ticks read 17–19%):
 * the ticks' ceiling, the same 10 points over the quiet level. */
const REST_OF_HOST_CEILING_EXACT = 0.4;
/** How far a window's VM wait for a CPU may go past its desktop and
 * workload's median over windows within the tick gate (the workload's, for
 * a desktop with none), where the ticks saw a burst that run time didn't: half
 * again, plus OWN_WAIT_SECONDS. */
const OWN_WAIT_FACTOR = 1.5;
const OWN_WAIT_SECONDS = 1;
const ALWAYS_ON_CEILING = 0.25;
const OTHERS_GPU_CEILING = 5;
const USER_CPU_SECONDS = 1;
/** What crux's NFS server may serve over a stretch: its threads work in
 * no service, outside every other gate, and a machine in the house reading
 * from it would load crux's CPU and disks for one desktop's run alone. */
const NFSD_BYTES = 8 * 2 ** 20;
/** And the calls it may answer: metadata work (lookups, directory
 * listings) loads it with few bytes. A mounted, idle client renews its
 * lease about once a minute. */
const NFSD_CALLS = 1000;
/** How far past their night's median the rest of the card's busy shares
 * may go over a stretch, in percentage points, on top of one sample at
 * 100%: a burst there (a photo library's thumbnails, say) would land on
 * some desktops and not others. */
const OTHERS_GPU_EXTRA = 5;

/** The Nix daemon's, every other service's but the always-on ones', and
 * those that came and went's CPU over a stretch, together: one limit for
 * all of them, so work split across many small services still counts. */
const otherCpu = (load: Load): number =>
  (load.units["nix-daemon.service"]?.cpuSeconds ?? 0) +
  load.otherServicesCpuSeconds +
  load.comeAndGoneCpuSeconds;

/** The stretch from before a run's boot to its result. */
const WHOLE_RUN = "the whole run";

/** From how long a timed step is held to the windows' rate too. */
const LONG_STEP_SECONDS = 10;

/** Whether a stretch is held to the windows' always-on rate. */
const atWindowsRate = (
  night: Baseline,
  stretch: string,
  seconds: number,
): boolean =>
  stretch === "the window" ||
  stretch === WHOLE_RUN ||
  (seconds >= LONG_STEP_SECONDS && (night.cpu ?? 0) > (night.cpuSteps ?? 0));

/** The night's usual always-on CPU for a stretch like this one. */
const usualCpu = (
  night: Baseline,
  stretch: string,
  seconds: number,
): number | undefined => {
  if (stretch === "the window" || stretch === WHOLE_RUN) {
    return night.cpu;
  }
  // A long step at the services' steady rate over the windows is no burst:
  // the steps' median runs lower (most are launches of a few seconds), and a
  // 20 s step at the windows' rate passed it (the 12-25 1-run's key test:
  // 3.9-4.2 s in 19-21 s on four desktops, Domicile's 3.6 s just under).
  // A short step (mostly a launch) keeps the steps' own, tighter rate.
  return atWindowsRate(night, stretch, seconds) && night.cpu !== undefined
    ? night.cpu
    : night.cpuSteps;
};

/** What a stretch was held against: the night's usual, or the ceiling when
 * the usual is over it. */
const against = (
  usual: number,
  ceiling: number,
  unit: string,
  over: string,
): string =>
  usual > ceiling
    ? `against a ceiling of ${ceiling.toFixed(1)}${unit} (its median over ${over} was ${usual.toFixed(1)}%)`
    : `against ${usual.toFixed(1)}${unit} over ${over}`;

/** The fixed part of a stretch's allowances: smaller for a timed step
 * (a launch of a few seconds) than for the window, where it is
 * OTHER_CPU_SECONDS and USER_CPU_SECONDS. */
const STEP_FIXED = 0.4;
const fixedShare = (stretch: string): number =>
  stretch === "the window" || stretch === WHOLE_RUN ? 1 : STEP_FIXED;
const otherFixed = (stretch: string): number =>
  OTHER_CPU_SECONDS * fixedShare(stretch);
const userFixed = (stretch: string): number =>
  USER_CPU_SECONDS * fixedShare(stretch);

/** A run's window and timed steps' readings of the rest of crux. */
const stretches = (run: Run): z.infer<typeof loadSchema>[] =>
  run.otherLoad
    ? [
        run.otherLoad.window,
        ...Object.values(run.otherLoad.steps),
        ...(run.otherLoad.run === undefined ? [] : [run.otherLoad.run]),
      ]
    : [];

/** nvidia-smi's clock event reasons that hold the card's clocks for heat
 * or power: hardware slowdown, software and hardware thermal slowdowns,
 * and power brake. Not its software power cap (0x4), which a card can
 * report outside heavy load. */
const HEAT_OR_POWER_REASONS = 0x8 | 0x20 | 0x40 | 0x80;

/** What held the card's clocks back for heat or power at a stretch's
 * ends. The CPUs' throttle events are tabled, not refused: no night has
 * read them yet, and Intel counts one package event once per CPU. */
const heatReasons = (load: Load): string[] => {
  const heat = load.thermal;
  if (heat === undefined) {
    return [];
  }
  const held = [
    ...new Set(
      [heat.start, heat.end].flatMap((end) =>
        end.gpus.flatMap((gpu) =>
          // "[N/A]" parses as NaN, which holds no bits.
          (Number.parseInt(gpu.clockEventReasons, 16) &
            HEAT_OR_POWER_REASONS) ===
          0
            ? []
            : [gpu.clockEventReasons],
        ),
      ),
    ),
  ];
  return held.map(
    (reasons) => `the card held its clocks for heat or power (${reasons})`,
  );
};

/** Each time in a run (its window, timed steps and the whole run) that
 * crux did other work: a runner on the GPU; a
 * runner, the Nix daemon, any other service but crux's always-on ones
 * (benchmark.py's ALWAYS_ON), or those that came and went, over OTHER_CPU
 * of a core; sessions over USER_CPU; a pool's scrub, resilver or trim. */
const otherLoad = (run: Run, night: Baseline): string[] =>
  run.otherLoad
    ? [
        ["the window", run.otherLoad.window] as const,
        ...Object.entries(run.otherLoad.steps),
        ...(run.otherLoad.run === undefined
          ? []
          : [[WHOLE_RUN, run.otherLoad.run] as const]),
      ].flatMap(([stretch, load]) => [
        ...(load.userCpuSeconds > userFixed(stretch) + USER_CPU * load.seconds
          ? [
              `run ${String(run.run)}, ${stretch}: sessions on crux used ${load.userCpuSeconds.toFixed(2)} s of CPU in ${load.seconds.toFixed(1)} s`,
            ]
          : []),
        ...((load.sessionsSmPercentSum ?? 0) > 100
          ? [
              `run ${String(run.run)}, ${stretch}: a session on crux used the card (${String(load.sessionsSmPercentSum)}% busy summed over ${String(load.gpuSamples)} samples)`,
            ]
          : []),
        ...(load.camerasRunning
          ? [
              `run ${String(run.run)}, ${stretch}: crux's cameras were running (a night stops them)`,
            ]
          : []),
        ...pausedReasons(load.pausedRunning ?? []).map(
          (reason) => `run ${String(run.run)}, ${stretch}: ${reason}`,
        ),
        ...((load.nfsdCalls ?? 0) > NFSD_CALLS * fixedShare(stretch)
          ? [
              `run ${String(run.run)}, ${stretch}: crux's NFS server answered ${String(load.nfsdCalls)} calls`,
            ]
          : []),
        ...((load.nfsdBytes ?? 0) > NFSD_BYTES * fixedShare(stretch)
          ? [
              `run ${String(run.run)}, ${stretch}: crux's NFS server served ${(
                (load.nfsdBytes ?? 0) / 2 ** 20
              ).toFixed(1)} MiB`,
            ]
          : []),
        ...load.zfsBusy.map(
          (line) =>
            `run ${String(run.run)}, ${stretch}: a pool was busy (${line})`,
        ),
        ...(load.backupImported === true
          ? [
              `run ${String(run.run)}, ${stretch}: crux's backup pool (tank-backup) was imported (its hand-run backup copies to it)`,
            ]
          : []),
        ...heatReasons(load).map(
          (reason) => `run ${String(run.run)}, ${stretch}: ${reason}`,
        ),
        ...alwaysOnBurst(run, stretch, load, night),
        ...restOfHostBurst(run, stretch, load, night),
        ...(
          [
            ["shader cores", night.sm, load.othersSmPercentSum],
            ["video engines", night.video, load.othersVideoPercentSum],
          ] as const
        ).flatMap(([engines, usual, sum]) =>
          usual !== undefined &&
          sum !== null &&
          sum !== undefined &&
          load.gpuSamples > 0 &&
          sum >
            (Math.min(usual, OTHERS_GPU_CEILING) + OTHERS_GPU_EXTRA) *
              load.gpuSamples +
              100
            ? [
                `run ${String(run.run)}, ${stretch}: the rest of the card's ${engines} were ${(sum / load.gpuSamples).toFixed(1)}% busy over ${String(load.gpuSamples)} samples, ${against(usual, OTHERS_GPU_CEILING, "%", "the night")}`,
              ]
            : [],
        ),
        ...(otherCpu(load) > otherFixed(stretch) + OTHER_CPU * load.seconds
          ? [
              `run ${String(run.run)}, ${stretch}: the Nix daemon, other services and those that came and went together used ${otherCpu(load).toFixed(2)} s of CPU in ${load.seconds.toFixed(1)} s`,
            ]
          : []),
        ...load.services
          .filter(
            (service) =>
              service.cpuSeconds >
              otherFixed(stretch) + OTHER_CPU * load.seconds,
          )
          .map(
            (service) =>
              `run ${String(run.run)}, ${stretch}: ${service.kind} used ${service.cpuSeconds.toFixed(2)} s of CPU in ${load.seconds.toFixed(1)} s`,
          ),
        ...Object.entries(load.units).flatMap(([unit, used]) => [
          ...(used.smPercentSum > 0
            ? [`run ${String(run.run)}, ${stretch}: ${unit} used the GPU`]
            : []),
          ...(unit !== "nix-daemon.service" &&
          used.cpuSeconds > otherFixed(stretch) + OTHER_CPU * load.seconds
            ? [
                `run ${String(run.run)}, ${stretch}: ${unit} used ${used.cpuSeconds.toFixed(2)} s of CPU in ${load.seconds.toFixed(1)} s`,
              ]
            : []),
        ]),
      ])
    : [];

/** A stretch where crux's always-on services went past their night's
 * usual (capped at ALWAYS_ON_CEILING) by ALWAYS_ON_EXTRA. */
const alwaysOnBurst = (
  run: Run,
  stretch: string,
  load: Load,
  night: Baseline,
): string[] => {
  const usual = usualCpu(night, stretch, load.seconds);
  return usual !== undefined &&
    load.alwaysOnCpuSeconds >
      otherFixed(stretch) +
        (Math.min(usual, ALWAYS_ON_CEILING) + ALWAYS_ON_EXTRA) * load.seconds
    ? [
        `run ${String(run.run)}, ${stretch}: crux's always-on services used ${load.alwaysOnCpuSeconds.toFixed(2)} s of CPU in ${load.seconds.toFixed(1)} s, ${against(usual * 100, ALWAYS_ON_CEILING * 100, "% of a core", `the night's ${atWindowsRate(night, stretch, load.seconds) ? "windows" : "timed steps"}`)}`,
      ]
    : [];
};

/** Where a stretch's CPU outside every service went, where the run read
 * it: kernel threads, interrupts and the busiest softirqs, and the
 * kernel's memory work. */
/** Where a burst went over the window's 10 s intervals: the root's own CPU
 * in user mode (a program) and in the kernel, guest time (a VM), the busiest
 * interval, and the top-level cgroups that came and went. */
const intervalSplit = (load: Load): string => {
  const intervals = load.cruxIntervals ?? [];
  if (intervals.length === 0) {
    return "";
  }
  const total = (pick: (i: (typeof intervals)[number]) => number | null) =>
    // The root's ticks less its children's exact use: about, summed
    // before it is held at 0.
    Math.max(
      0,
      intervals.reduce((sum, i) => sum + (pick(i) ?? 0), 0),
    );
  const busiest = intervals.reduce((a, b) =>
    b.rootOnly.usage / b.seconds > a.rootOnly.usage / a.seconds ? b : a,
  );
  const at = intervals
    .slice(0, intervals.indexOf(busiest))
    .reduce((sum, i) => sum + i.seconds, 0);
  const came = [...new Set(intervals.flatMap((i) => i.cameAndWent))].toSorted();
  const timed = intervals.filter(
    (i) =>
      i.runSeconds !== undefined &&
      i.busyTickSeconds !== undefined &&
      i.rootOnlyRunSeconds !== undefined,
  );
  const sum = (pick: (i: (typeof intervals)[number]) => number | undefined) =>
    timed.reduce((total, i) => total + (pick(i) ?? 0), 0);
  // The ticks' busy time beside the scheduler's exact run time: a burst only
  // the ticks see isn't work.
  const exact =
    timed.length === 0
      ? ""
      : `; by the scheduler's clock: busy ${sum((i) => i.runSeconds).toFixed(1)} s against ${sum((i) => i.busyTickSeconds).toFixed(1)} s by the tick, root's own ${sum((i) => i.rootOnlyRunSeconds).toFixed(1)} s`;
  const busyIntervals = intervals.filter(
    (i) => i.rootOnly.usage / i.seconds > 0.2,
  ).length;
  return `; by 10 s: root's own user ${total((i) => i.rootOnly.user).toFixed(1)} s, kernel ${total((i) => i.rootOnly.system).toFixed(1)} s, guest ${total((i) => i.guestSeconds).toFixed(1)} s; ${String(busyIntervals)} of ${String(intervals.length)} intervals over 0.2 of a core, the busiest ${(busiest.rootOnly.usage / busiest.seconds).toFixed(2)} at ${at.toFixed(0)} s, root processes ${busiest.rootProcs === null ? "unread" : String(busiest.rootProcs)}${came.length === 0 ? "" : `; top-level cgroups that came and went: ${came.join(", ")}`}${exact}`;
};

const kernelSplit = (load: Load): string => {
  const kernel = load.kernel;
  if (kernel === undefined) {
    return "";
  }
  const seconds = (value: number | undefined) => (value ?? 0).toFixed(1);
  const busiest = Object.entries(kernel.softirqs)
    .toSorted(([, a], [, b]) => b - a)
    .slice(0, 3)
    .map(([name, count]) => `${name} ${String(count)}`);
  const memory = Object.entries(kernel.vmstat)
    .filter(([, count]) => count > 0)
    .map(([name, count]) => `${name} ${String(count)}`);
  // Root's ticks less its children's exact use: about, never below 0.
  return ` (root-only CPU, kernel threads and interrupts, ${kernel.threadsCpuSeconds === null ? "unread" : `about ${Math.max(0, kernel.threadsCpuSeconds).toFixed(1)} s`}; system ${seconds(kernel.modesSeconds.system)} s, irq ${seconds(kernel.modesSeconds.irq)} s, softirq ${seconds(kernel.modesSeconds.softirq)} s, iowait ${seconds(kernel.modesSeconds.iowait)} s${busiest.length === 0 ? "" : `; softirqs ${busiest.join(", ")}`}${memory.length === 0 ? "" : `; ${memory.join(", ")}`}${kernel.ksmFullScans ? `; KSM full scans ${String(kernel.ksmFullScans)}` : ""}${intervalSplit(load)})`;
};

/** A window where the rest of crux's CPU went past the night's windows'
 * median (capped at REST_OF_HOST_CEILING) by REST_OF_HOST_EXTRA: kernel
 * threads work in no service, so this is the only gate that sees them.
 * Windows only: over a launch or a whole run (its boot) ZFS's threads
 * mostly do the desktop's own disk work, which differs by desktop (on the
 * 12-26 night, whole runs 40–75% of a core, launches 17–141%), so those
 * stretches lean on the backup-pool, scrub and per-service gates instead. */
const restOfHostBurst = (
  run: Run,
  stretch: string,
  load: Load,
  night: Baseline,
): string[] => {
  const usual = night.rest;
  if (stretch !== "the window" || usual === undefined) {
    return [];
  }
  const limit = (median: number, ceiling: number) =>
    REST_OF_HOST_SECONDS * fixedShare(stretch) +
    (Math.min(median, ceiling) + REST_OF_HOST_EXTRA) * load.seconds;
  const ceiling = night.exact
    ? REST_OF_HOST_CEILING_EXACT
    : REST_OF_HOST_CEILING;
  const rest = restCpu(load, night.exact);
  if (rest > limit(usual, ceiling)) {
    return [
      `run ${String(run.run)}, ${stretch}: the rest of crux (its kernel threads, the GPU sampler and every service outside this runner) used ${rest.toFixed(2)} s of CPU${night.exact ? " by the scheduler's clock" : ""} in ${load.seconds.toFixed(1)} s, ${against(usual * 100, ceiling * 100, "% of a core", "the night's windows")}${kernelSplit(load)}`,
    ];
  }
  // A burst only the ticks see (ticks above run time) used no CPU, but
  // whatever woke with the tick may still have held the VM off its CPUs: past
  // the tick gate, the VM's own wait for a CPU must stay near its usual over
  // the night's windows within the tick gate, and the ticks' excess must be
  // in user mode, as the 12-30 bursts were (a kernel thread in the root
  // cgroup, which run time can show late, would read as system time).
  const usualTicks = night.restTicks;
  if (
    !night.exact ||
    usualTicks === undefined ||
    !pastTicks(load, usualTicks)
  ) {
    return [];
  }
  const ticks = restCpu(load, false);
  const excess = ticks - rest;
  // Ticks no higher than run time saw no burst run time missed: the window
  // passed the gate above on its own (quiet windows read about 10 points
  // lower by the tick, so a busy but fair one can pass that gate by run
  // time and still cross the ticks').
  if (excess <= 0) {
    return [];
  }
  const rootUser = (load.cruxIntervals ?? []).reduce(
    (sum, i) => sum + i.rootOnly.user,
    0,
  );
  const wait = ownWaitSeconds(load) ?? Number.POSITIVE_INFINITY;
  const usualWait =
    night.ownWait.get(`${run.desktop}\0${run.workload}`) ??
    night.ownWaitWorkload.get(run.workload);
  const heading = `run ${String(run.run)}, ${stretch}: crux's ticks read ${ticks.toFixed(2)} s of CPU outside this runner in ${load.seconds.toFixed(1)} s (${(usualTicks * 100).toFixed(1)}% of a core usual), ${excess.toFixed(2)} s more than its run time`;
  if (rootUser < excess / 2) {
    return [
      `${heading}, and only ${rootUser.toFixed(2)} s of it in user mode outside every service: kernel work run time may show late${kernelSplit(load)}`,
    ];
  }
  return usualWait !== undefined &&
    wait <= usualWait * load.seconds * OWN_WAIT_FACTOR + OWN_WAIT_SECONDS
    ? []
    : [
        `${heading}, and this runner's tasks waited ${wait.toFixed(2)} s for a CPU, against ${usualWait === undefined ? "no window within the tick gate" : `${(usualWait * load.seconds).toFixed(2)} s usual for ${run.desktop} ${run.workload}`}${kernelSplit(load)}`,
      ];
};

/** Each run's rest-of-crux CPU over the window: all but this runner's, as
 * % of one core. */
const restOfHostPercents = (group: readonly Run[], exact: boolean): number[] =>
  group.flatMap((run) => {
    const window = run.otherLoad?.window;
    return window === undefined || window.seconds <= 0
      ? []
      : [Math.round((restCpu(window, exact) / window.seconds) * 1000) / 10];
  });

const restOfHostFields = (group: readonly Run[], exact: boolean) => {
  const percents = restOfHostPercents(group, exact);
  if (percents.length === 0) {
    return {};
  }
  const average = (pick: (load: Load) => number | null | undefined) => {
    const values = group.map((run) => {
      const window = run.otherLoad?.window;
      const sum = window === undefined ? null : pick(window);
      return window === undefined ||
        sum === null ||
        sum === undefined ||
        window.gpuSamples <= 0
        ? null
        : Math.round((sum / window.gpuSamples) * 10) / 10;
    });
    return values.some((value) => value === null)
      ? null
      : median(values.flatMap((value) => (value === null ? [] : [value])));
  };
  return {
    othersGpu: average((load) => load.othersSmPercentSum),
    othersVideo: average((load) => load.othersVideoPercentSum),
    restOfHost: median(percents),
    restOfHostExact: exact,
    restOfHostRange: [Math.min(...percents), Math.max(...percents)] as [
      number,
      number,
    ],
  };
};

/** The most CPU the host may take for its other work in any run, as % of
 * one core, before that run's CPU and timings stop being the desktop's
 * own. */
const STEAL_LIMIT = 5;

/** Clock sources a guest reads without leaving the VM (the vDSO's). */
const FAST_CLOCKSOURCES = new Set(["kvm-clock", "tsc"]);

/** The programs the harness runs in its own cgroup, by `comm`: the test
 * driver's shells (bash, sh), the `base64` its commands' output goes
 * through and a `timeout` it may wrap one in; the listing's own `cat`; the
 * page-work readers (`bench-eval`, a Python script, so python3.N); and the
 * root `runuser` parents of the apps' commands (`in_the_session`). */
const HARNESS_PROGRAM =
  /^(bash|sh|base64|timeout|cat|runuser|python3(\.\d+)?)$/;

/** Fewer animation frames in a second than this is a page held to a lower
 * rate (Chromium's Energy Saver holds pages to 30; QEMU's display
 * refreshes at 75 Hz unless told otherwise). */
const THROTTLED_FRAMES = 45;

/** Every desktop the benchmark has: a night that leaves one out isn't the
 * whole comparison. */
export const ALL_DESKTOPS = [
  "console",
  "domicile",
  "sway",
  "hyprland",
  "gnome",
  "plasma",
] as const;

export /**
 * Why these results aren't fit to publish, if they aren't: a desktop or
 * workload asked for with no finished run, drawn in software, on any engine
 * build but the official one, too few runs to call a difference, editors
 * that activated different extensions, or an app on Domicile that
 * reached for something its Electron host lacks; also a group with runs
 * that failed, runs from more than one attempt, a key press a page missed,
 * an extension that failed, and groups set up differently (keyboard focus,
 * pixel ratio, page area); a desktop's animation callbacks faster than its
 * refresh; a guest kernel older than 6.19, mixed, or unrecorded; a run
 * count not given or uneven; runs of more than one commit, or none
 * recorded; a program at different versions; a program in the harness's
 * cgroup it doesn't run; a measure some desktops lack.
 * None: they are.
 */
const unpublishable = (
  rows: readonly Row[],
  expected?: number,
  desktops?: readonly string[],
  stopped: readonly string[] = [],
  jobResult?: string,
): string[] => {
  const runs = Math.min(
    ...rows.map((row) => row.runs),
    expected ?? Number.POSITIVE_INFINITY,
  );
  let ways = 1;
  for (let k = 1; k <= runs; k++) {
    ways = (ways * (runs + k)) / k;
  }
  const warned = rows.filter((row) => row.hostWarnings.length > 0);
  const missing = (desktops ?? []).flatMap((desktop) =>
    workloadsOf(desktop)
      .filter(
        (workload) =>
          !rows.some(
            (row) => row.desktop === desktop && row.workload === workload,
          ),
      )
      .map((workload) => `${desktop} ${workload}`),
  );
  const extensionSets = new Set(
    rows.flatMap((row) => row.extensionSets.map((set) => set.join(" "))),
  );
  const short =
    expected === undefined ? [] : rows.filter((row) => row.runs !== expected);
  const attempts = new Set(rows.flatMap((row) => row.attempts));
  const gpuEpochs = new Set(rows.flatMap((row) => row.gpuEpochs));
  const ownUnits = new Set(rows.flatMap((row) => row.ownUnits));
  const cpuPolicies = new Set(rows.flatMap((row) => row.cpuPolicies));
  const missedKeys = rows.filter(
    // Unrecorded where the key test runs counts as missed: it can't be
    // shown it wasn't.
    (row) =>
      (row.measures.keysAnswered?.min ??
        (row.workload === "chat-and-web" ? 0 : KEYS)) < KEYS,
  );
  const unevenPages = rows.flatMap((row) =>
    Object.entries(row.pageTaskSpread)
      .filter(([, { min, max }]) => max - min > PAGE_TASK_SPREAD_SECONDS)
      .map(
        ([app, { min, max }]) =>
          `${row.desktop} ${row.workload} ${app}: ${min.toFixed(1)}–${max.toFixed(1)} s`,
      ),
  );
  // A dialog closed in some runs or desktops and not others: whatever Slack
  // keeps doing after one closes is in some runs only.
  const slackRows = rows.filter((row) =>
    workloadApps(row.workload).includes("slack"),
  );
  // By workload: a dialog the server sends at a time can reach a turn's
  // later workload and not its earlier one.
  const dialogSets = new Map<string, Set<string>>();
  for (const row of slackRows) {
    const sets = dialogSets.get(row.workload) ?? new Set<string>();
    sets.add(Object.keys(row.slackDialogsClosed).join(", "));
    dialogSets.set(row.workload, sets);
  }
  const unevenDialogs =
    [...dialogSets.values()].some((sets) => sets.size > 1) ||
    slackRows.some((row) =>
      Object.values(row.slackDialogsClosed).some((count) => count !== row.runs),
    )
      ? slackRows.map(
          (row) =>
            `${row.desktop} ${row.workload}: ${
              Object.entries(row.slackDialogsClosed)
                .map(
                  ([label, count]) =>
                    `${label} ×${String(count)} of ${String(row.runs)}`,
                )
                .join(", ") || "none"
            }${row.slackDialogShapes.length === 0 ? "" : ` (shapes: ${row.slackDialogShapes.join("; ")})`}`,
        )
      : [];
  const extensionFailures = rows.flatMap((row) =>
    row.extensionFailures.map(
      (failure) => `${row.desktop} ${row.workload} ${failure}`,
    ),
  );
  const differences = setupDifferences(rows);
  const helperSets = new Set(
    rows
      .filter((row) => row.workload === "chat-web-and-editor")
      .map((row) => editorHelpers(row.editorProcesses).join(", ")),
  );
  const workflowRuns = new Set(rows.flatMap((row) => row.workflowRuns));
  const cpus = new Set(rows.flatMap((row) => row.cpus));
  const clocksources = new Set(rows.flatMap((row) => row.clocksources));
  const kernels = new Set(rows.flatMap((row) => row.kernels));
  const varied = rows.filter((row) => row.setupVaries.length > 0);
  const stolen = rows.filter((row) => row.stealWorst > STEAL_LIMIT);
  const stalled = rows.filter((row) => row.stalls.length > 0);
  const dark = rows.filter((row) => row.darkPages.length > 0);
  const shownDifferently = rows.flatMap((row) => {
    const domicile = rows.find(
      (other) => other.desktop === DOMICILE && other.workload === row.workload,
    );
    if (domicile === undefined || row === domicile) {
      return [];
    }
    const keys = new Set([
      ...Object.keys(row.shown),
      ...Object.keys(domicile.shown),
    ]);
    return [...keys]
      .filter((key) => row.shown[key] !== domicile.shown[key])
      .map(
        (key) =>
          `${row.desktop} ${row.workload} ${key}: ${row.shown[key] ?? "none"} against Domicile's ${domicile.shown[key] ?? "none"}`,
      );
  });
  const settings = new Set(rows.flatMap((row) => row.settings));
  const animated = rows.flatMap((row) => {
    const domicile = rows.find(
      (other) => other.desktop === DOMICILE && other.workload === row.workload,
    );
    return domicile === undefined || row === domicile
      ? []
      : Object.entries(row.animations)
          .filter(([app, count]) => count !== (domicile.animations[app] ?? 0))
          .map(
            ([app, count]) =>
              `${row.desktop} ${row.workload} ${app}: ${String(count)} against Domicile's ${String(domicile.animations[app] ?? 0)}`,
          );
  });
  const services = new Set(
    rows
      .filter((row) => row.workload === "chat-web-and-editor")
      .map((row) => String(nodeServices(row.editorProcesses))),
  );
  const runCounts = new Set(rows.map((row) => row.runs));
  const unofficial = rows.filter(
    (row) =>
      row.desktop.startsWith(DOMICILE) &&
      JSON.stringify(row.engineBuilds) !== JSON.stringify(["official"]),
  );
  const strangers = rows.flatMap((row) => {
    const others = row.harnessProcesses.filter(
      (name) => !HARNESS_PROGRAM.test(name),
    );
    return others.length === 0
      ? []
      : [`${row.desktop} ${row.workload}: ${others.join(", ")}`];
  });
  const commits = new Set(rows.flatMap((row) => row.commits));
  const unmeasured = [...new Set(rows.map((row) => row.workload))].flatMap(
    (workload) => {
      const group = rows.filter((row) => row.workload === workload);
      const taken = (row: Row) => [
        ...Object.keys(row.measures),
        ...(row.sessionOwnMib === undefined ? [] : ["sessionOwnMib"]),
      ];
      const all = new Set(group.flatMap(taken));
      return group.flatMap((row) => {
        const lacking = [...all].filter((name) => !taken(row).includes(name));
        return lacking.length === 0
          ? []
          : [`${row.desktop} ${row.workload}: ${lacking.join(", ")}`];
      });
    },
  );
  const versioned = [
    ...Map.groupBy(
      [...new Set(rows.flatMap((row) => row.binaries))].flatMap((binary) => {
        // A suffix after the version (`slack-4.53.292-fhs`) is kept out
        // of it, so such a name is still compared.
        const [, name, version] =
          /^(.+?)-(\d[^-]*)(?:-[^\d].*)?$/.exec(binary) ?? [];
        return name === undefined || version === undefined
          ? []
          : [{ name, version }];
      }),
      (program) => program.name,
    ),
  ]
    .map(
      ([name, programs]) =>
        [
          name,
          [...new Set(programs.map((program) => program.version))],
        ] as const,
    )
    .filter(([, versions]) => versions.length > 1)
    .map(([name, versions]) => `${name}: ${versions.toSorted().join(", ")}`);
  const notCompared = rows.filter(
    (row) =>
      !(ALL_DESKTOPS as readonly string[]).includes(row.desktop) ||
      row.workload === "overview",
  );
  return [
    ...(notCompared.length > 0
      ? [
          `Runs that aren't part of the comparison are among these (${notCompared.map((row) => `${row.desktop} ${row.workload}`).join(", ")}): the overview trace measures nothing to compare.`,
        ]
      : []),
    ...(rows.length > 0 && !rows.some((row) => row.desktop === DOMICILE)
      ? ["No Domicile runs: every comparison with Domicile's went unchecked."]
      : []),
    ...(rows.some((row) => row.slowPages.length > 0)
      ? [
          `A page ran fewer than ${String(THROTTLED_FRAMES)} animation frames in a second (${rows
            .filter((row) => row.slowPages.length > 0)
            .map(
              (row) =>
                `${row.desktop} ${row.workload}: ${row.slowPages.join(", ")}`,
            )
            .join(
              "; ",
            )}): held to a lower rate, as a throttle would, it does less work than the others' pages.`,
        ]
      : []),
    ...(rows.some((row) => row.othersGpu === null || row.othersVideo === null)
      ? [
          "The rest of crux's card wasn't recorded on a GPU run (a gpu-usage service older than its `others` totals): what else used the card in the window can't be shown.",
        ]
      : []),
    ...(rows.some((row) => row.otherLoad.length > 0)
      ? [
          `Something else ran on crux during a measurement (${rows
            .filter((row) => row.otherLoad.length > 0)
            .map(
              (row) =>
                `${row.desktop} ${row.workload}: ${row.otherLoad.join(", ")}`,
            )
            .join("; ")}): it shared the CPU or GPU with the desktop.`,
        ]
      : []),
    ...(rows.some((row) => row.serviceRestarts.length > 0)
      ? [
          `systemd restarted a service over the window (${rows
            .filter((row) => row.serviceRestarts.length > 0)
            .map(
              (row) =>
                `${row.desktop} ${row.workload}: ${row.serviceRestarts.join(", ")}`,
            )
            .join(
              "; ",
            )}): a part that crashed or restarted did other work than on the other desktops.`,
        ]
      : []),
    ...(rows.some((row) => row.targetsAfter.length > 0)
      ? [
          `A browser held other pages than the workload's after the window (${rows
            .filter((row) => row.targetsAfter.length > 0)
            .map(
              (row) =>
                `${row.desktop} ${row.workload}: ${row.targetsAfter.join(", ")}`,
            )
            .join(
              "; ",
            )}): a page one desktop kept and another didn't is other work.`,
        ]
      : []),
    ...(rows.some((row) => row.policyUnwatched.length > 0)
      ? [
          `A browser didn't watch the managed policy's directory (${rows
            .filter((row) => row.policyUnwatched.length > 0)
            .map(
              (row) =>
                `${row.desktop} ${row.workload}: ${row.policyUnwatched.join(", ")}`,
            )
            .join(
              "; ",
            )}): it may have run without the policy every desktop's browser shares.`,
        ]
      : []),
    ...(rows.some((row) => row.repeatedRuns)
      ? [
          `Two runs share a number in ${rows
            .filter((row) => row.repeatedRuns)
            .map((row) => `${row.desktop} ${row.workload}`)
            .join(", ")}: one run is counted twice.`,
        ]
      : []),
    ...(rows.some((row) => row.incomplete > 0)
      ? [
          "Some runs lack a record the checks here read (steal over the launches, what pages showed, their states, animations, stalls or host warnings, whether a launch was timed on its page's last document, its pages' work, the Slack dialogs closed, the harness's CPU with each sample and what ran in its cgroup, lasting processes that restarted, whether the browser watched the managed policy, or on crux which paused services ran, a session's use of the card, the rest of the card's video engines, crux's heat, disks and backup pool): those checks couldn't be made.",
        ]
      : []),
    ...(rows.some((row) => row.unattributed > 0)
      ? [
          "Some runs didn't come from a workflow run (no run, attempt or clock source recorded): they can't be told apart from runs made elsewhere.",
        ]
      : []),
    ...(workflowRuns.size > 1
      ? [
          `The runs came from ${String(workflowRuns.size)} workflow runs, not one night's comparison.`,
        ]
      : []),
    ...(cpus.size > 1
      ? [
          `The runs ran on ${String(cpus.size)} different CPUs (${[...cpus].join(", ")}).`,
        ]
      : []),
    ...(kernels.size > 1 || [...kernels].some((kernel) => !pacesFlips(kernel))
      ? [
          `The guests ran ${kernels.size > 1 ? "different kernels" : "a kernel"} (${[...kernels].toSorted().join(", ")}): only one kernel, 6.19 or newer, paces every desktop's virtio-gpu flips to the output's refresh alike.`,
        ]
      : []),
    ...(clocksources.size > 1
      ? [
          `The guests read time from different clock sources (${[...clocksources].join(", ")}), whose reads cost differently.`,
        ]
      : []),
    ...([...clocksources].some((source) => !FAST_CLOCKSOURCES.has(source)) ||
    rows.some((row) => row.clocksources.length === 0)
      ? [
          `A guest read time from a clock QEMU emulates, or didn't record its clock (${[...clocksources].join(", ") || "none"}): each read is a trip to QEMU, so CPU counts how often a program reads the clock.`,
        ]
      : []),
    ...(rows.some((row) => row.otherRefs.length > 0)
      ? [
          `Runs from a workflow run on something other than main (${[...new Set(rows.flatMap((row) => row.otherRefs))].join(", ")}): only main's nights count, and only they are released.`,
        ]
      : []),
    ...(rows.some((row) => row.fastFrames.length > 0)
      ? [
          `A page's animation callbacks ran faster than its output refreshes (${rows
            .filter((row) => row.fastFrames.length > 0)
            .map(
              (row) =>
                `${row.desktop} ${row.workload}: ${row.fastFrames.join(", ")}`,
            )
            .join(
              "; ",
            )}): a compositor that answers frame callbacks faster than it shows frames would read as smoother, and would draw whatever keeps asking for frames more often, which costs it CPU and GPU.`,
        ]
      : []),
    ...(rows.some((row) => row.smSampled.runs > 0) &&
    !rows.some((row) => row.smSampled.sampled > 0)
      ? [
          "On no GPU run did the driver give QEMU's share of the card in any sample (pmon's \"-\"): GPU busy would read 0 for every desktop alike.",
        ]
      : []),
    ...(rows.some((row) => row.clockSyscalls > 0)
      ? [
          `A guest's clock reads left the vDSO for a system call, or that wasn't checked (${rows
            .filter((row) => row.clockSyscalls > 0)
            .map((row) => `${row.desktop} ${row.workload}`)
            .join(
              ", ",
            )}): kvm-clock without a stable TSC, so CPU counts how often a program reads the clock.`,
        ]
      : []),
    ...(rows.some((row) => row.focusLogged > 0)
      ? [
          `A run logged Domicile's windows and input at debug as its apps started (${rows
            .filter((row) => row.focusLogged > 0)
            .map((row) => `${row.desktop} ${row.workload}`)
            .join(
              ", ",
            )}): a diagnostic (\`BENCH_FOCUS_LOG\`), whose extra logging lands in Domicile's timed launches.`,
        ]
      : []),
    ...(varied.length > 0
      ? [
          `A group's own runs were set up differently (${varied.map((row) => `${row.desktop} ${row.workload}: ${row.setupVaries.join(", ")}`).join("; ")}).`,
        ]
      : []),
    ...(stalled.length > 0
      ? [
          `A desktop said a page stalled, or a part of it restarted, or a program crashed (${stalled.map((row) => `${row.desktop} ${row.workload}`).join(", ")}). See Stalls and restarts.`,
        ]
      : []),
    ...(shownDifferently.length > 0
      ? [
          `A page showed something else than on Domicile, or a browser page ended the window in another state (${shownDifferently.join("; ")}): different work.`,
        ]
      : []),
    ...(dark.length > 0
      ? [
          `A page was drawn dark, or its scheme wasn't recorded (${dark.map((row) => `${row.desktop} ${row.workload}: ${row.darkPages.join(", ")}`).join("; ")}): a dark page is other CSS and images than the others' light ones.`,
        ]
      : []),
    ...(rows.some((row) => row.reducedMotionPages.length > 0)
      ? [
          `A page was asked for less motion, or that wasn't recorded (${rows
            .filter((row) => row.reducedMotionPages.length > 0)
            .map(
              (row) =>
                `${row.desktop} ${row.workload}: ${row.reducedMotionPages.join(", ")}`,
            )
            .join("; ")}): a page that honors it animates less.`,
        ]
      : []),
    ...(settings.size !== 1 || !settings.has(STANDARD_SETTINGS)
      ? [
          `The runs' timings weren't the standard ${STANDARD_SETTINGS} (${[...settings].join(" / ")}).`,
        ]
      : []),
    ...(animated.length > 0
      ? [
          `A shown page ran a different number of animations than Domicile's (${animated.join("; ")}): different work every frame.`,
        ]
      : []),
    ...(services.size > 1
      ? [
          `The editor ran a different number of Node services on different desktops (${[...services].join(" / ")}): its extension host, file watcher or another didn't run on one. See The editor's processes.`,
        ]
      : []),
    ...(stolen.length > 0
      ? [
          `The host took more than ${String(STEAL_LIMIT)}% of a core for its other work (steal) in a run of ${stolen.map((row) => `${row.desktop} ${row.workload}`).join(", ")}: those runs' CPU and timings aren't the desktop's alone.`,
        ]
      : []),
    ...(expected === undefined
      ? [
          "How many runs each group was asked for wasn't given, so a failed run can't be shown missing.",
        ]
      : []),
    ...(runCounts.size > 1
      ? [
          `The groups stand on different run counts (${rows.map((row) => `${row.desktop} ${row.workload} ${String(row.runs)}`).join(", ")}): a failure can track the result.`,
        ]
      : []),
    ...(commits.size > 1 || commits.has("unrecorded")
      ? [
          `The runs' code didn't come from one recorded commit (${[...commits].toSorted().join(", ")}): runs of different code aren't one comparison.`,
        ]
      : []),
    ...(versioned.length > 0
      ? [
          `A program ran at different versions (${versioned.join("; ")}): the desktops didn't all run the same apps, or a desktop's runs didn't.`,
        ]
      : []),
    ...(strangers.length > 0
      ? [
          `The harness's cgroup held programs the harness doesn't run (${strangers.join("; ")}): all of that cgroup's CPU is taken out of the desktop's, so theirs would be too.`,
        ]
      : []),
    ...(unmeasured.length > 0
      ? [
          `A measure some desktops took is missing from others in the same workload (${unmeasured.join("; ")}): those cells weren't compared.`,
        ]
      : []),
    ...(short.length > 0
      ? [
          `Runs failed or are extra: ${short.map((row) => `${row.desktop} ${row.workload} has ${String(row.runs)} of ${String(expected)}`).join(", ")}. A failure can track the result, and an extra run isn't one asked for, so these aren't the whole comparison asked for.`,
        ]
      : []),
    ...(jobResult === undefined && rows.some((row) => row.ownUnits.length > 0)
      ? [
          "How the job that measured the night on crux ended wasn't given, so a night canceled or timed out after its last result can't be told apart.",
        ]
      : []),
    ...(jobResult !== undefined && jobResult !== "success"
      ? [
          `The job that measured the night ended "${jobResult}", not "success" (canceled, timed out or failed), so its runs aren't the whole comparison asked for.`,
        ]
      : []),
    ...stopped.map(
      (why) =>
        `The night stopped before its end (${why}), so its runs aren't the whole comparison asked for.`,
    ),
    ...(gpuEpochs.size > 1
      ? [
          `The runs read the GPU in ${String(gpuEpochs.size)} epochs of crux's readings: they started over during the night (gpu-usage restarted, or the cameras ran), so the runs weren't measured alike.`,
        ]
      : []),
    ...(cpuPolicies.size > 1
      ? [
          `crux's speed settings or software changed during the night (${[...cpuPolicies].map((policies) => policies || "none").join("; ")}): its CPU or card may have run the same load at different speeds, or under other software, in different runs.`,
        ]
      : []),
    ...(ownUnits.size > 1
      ? [
          `The runs were measured by ${String(ownUnits.size)} runners (${[...ownUnits].join(", ")}), not one.`,
        ]
      : []),
    ...(attempts.size > 1
      ? [
          `The runs came from ${String(attempts.size)} attempts of the workflow (${[...attempts].join(", ")}), not one night's comparison.`,
        ]
      : []),
    ...([...attempts].some((attempt) => attempt !== 1)
      ? [
          "The runs came from a re-run of the workflow, not its first attempt: the first attempt's results aren't these.",
        ]
      : []),
    ...(desktops !== undefined && new Set(desktops).size !== desktops.length
      ? [
          "A desktop was asked for twice: its runs overwrote each other, and the run order isn't the balanced one.",
        ]
      : []),
    ...(desktops === undefined
      ? ["The desktops asked for weren't given, so none can be shown missing."]
      : ALL_DESKTOPS.filter((desktop) => !desktops.includes(desktop)).length > 0
        ? [
            `Not asked for: ${ALL_DESKTOPS.filter((desktop) => !desktops.includes(desktop)).join(", ")}. A comparison without them is not the whole one.`,
          ]
        : []),
    ...(unevenPages.length > 0
      ? [
          `A page's task time differed between runs by more than ${String(PAGE_TASK_SPREAD_SECONDS)} s of its window (${unevenPages.join(", ")}): the page or its host did more in some runs (a dialog or banner its server sent, say), so those runs aren't like for like.`,
        ]
      : []),
    ...(unevenDialogs.length > 0
      ? [
          `Slack's dialogs were closed in some runs and not others (${unevenDialogs.join("; ")}): what Slack does after one closes is in those runs only.`,
        ]
      : []),
    ...(missedKeys.length > 0
      ? [
          `A page missed key presses (${missedKeys.map((row) => `${row.desktop} ${row.workload}`).join(", ")}): its lag stands on the presses it saw, which leaves its worst out.`,
        ]
      : []),
    ...(extensionFailures.length > 0
      ? [
          `VSCodium extensions failed to activate (${extensionFailures.join(", ")}): that editor did less work.`,
        ]
      : []),
    ...differences.map((difference) => `Set up differently: ${difference}.`),
    ...(helperSets.size > 1
      ? [
          `The editor's extensions started different helpers on different desktops (${[...helperSets].map((set) => set || "none").join(" / ")}): one editor did less work. See The editor's processes.`,
        ]
      : []),
    ...(missing.length > 0
      ? [
          `No run finished for ${missing.join(", ")}: a comparison without them is not the one asked for.`,
        ]
      : []),
    // Drawn in software, as on GitHub's runners: no user runs this path.
    ...(rows.some((row) => row.host === undefined && row.desktop !== "console")
      ? ["Drawn in software (no host GPU readings): a check of the benchmark."]
      : []),
    ...(rows.some((row) => row.offTheCard.length > 0)
      ? [
          `An app's browser composited, rastered or drew WebGL off the card on a GPU run (${rows
            .filter((row) => row.offTheCard.length > 0)
            .map((row) => `${row.desktop} ${row.workload}`)
            .join(", ")}). See What each ran on.`,
        ]
      : []),
    ...(unofficial.length > 0
      ? [
          `Domicile didn't run the official engine build in every run (${unofficial.map((row) => `${row.desktop} ${row.workload}: ${row.engineBuilds.join(", ")}`).join("; ")}): only the official build is the one it ships; the checked build (DCHECKs, no PGO) is slower.`,
        ]
      : []),
    ...(runs < ENOUGH_RUNS
      ? [
          `Too few runs to call a difference: with ${String(runs)} run${runs === 1 ? "" : "s"} each, two desktops that are alike still show ranges that don't meet ${runs <= 1 ? "every time" : `1 time in ${String(Math.round(ways / 2))}`}. Publish from ${String(ENOUGH_RUNS)} runs or more.`,
        ]
      : []),
    ...(extensionSets.size > 1
      ? [
          "VSCodium activated different extensions on different runs, so the editor did different work. See Editor extensions differ.",
        ]
      : []),
    ...(warned.length > 0
      ? [
          `Domicile's Electron host warned that an app reached for something it lacks or failed (${warned.map((row) => `${row.desktop} ${row.workload}`).join(", ")}): the app may have skipped work the others did. See Electron host warnings.`,
        ]
      : []),
  ];
};

/** Whether a kernel release (`uname -r`) is 6.19 or newer, whose
 * virtio-gpu times its flips' vblank events to the output's refresh. */
const pacesFlips = (release: string): boolean => {
  const match = /^(\d+)\.(\d+)/.exec(release);
  if (match === null) {
    return false;
  }
  const [major, minor] = [Number(match[1]), Number(match[2])];
  return major > 6 || (major === 6 && minor >= 19);
};

/** The reasons not to publish, in bold, and the multiple-comparisons caveat. */
const chance = (
  rows: readonly Row[],
  expected?: number,
  desktops?: readonly string[],
  stopped: readonly string[] = [],
  jobResult?: string,
): string[] => [
  ...unpublishable(rows, expected, desktops, stopped, jobResult).map(
    (why) => `**Not results to publish: ${why}**`,
  ),
];

/** Every line Domicile's Electron host warned, by workload. */
const hostWarnings = (rows: readonly Row[]): string[] => {
  const warned = rows.filter((row) => row.hostWarnings.length > 0);
  return warned.length === 0
    ? []
    : [
        [
          "### Electron host warnings",
          ...warned.flatMap((row) => [
            "",
            `#### ${row.desktop}, ${row.workload}`,
            "",
            ...row.hostWarnings.map(
              (line) => `- \`${line.replaceAll("`", "'")}\``,
            ),
          ]),
        ].join("\n"),
      ];
};

/** Each GPU run's processes that drew through virgl (made a 3D context on
 * the card): what drew on the card beyond the drawers the run checks. */
const gpuContexts = (rows: readonly Row[]): string[] => {
  const drew = rows.filter((row) => row.gpuContexts.length > 0);
  return drew.length === 0
    ? []
    : [
        [
          "### What drew on the card",
          "",
          "Every program that made a 3D context on the host's card in any run (virgl): one missing here drew in software.",
          "",
          "| Desktop | Workload | Programs |",
          "| --- | --- | --- |",
          ...drew.map(
            (row) =>
              `| ${row.desktop} | ${row.workload} | ${row.gpuContexts.join(", ")} |`,
          ),
        ].join("\n"),
      ];
};

/** Every lasting process that ended or started again over the window,
 * and crux's CPU heat throttles, by run: tabled, not held against a run
 * (a service systemd restarted is). */
const endedProcesses = (rows: readonly Row[]): string[] => {
  const list = (pick: (row: Row) => readonly string[]) =>
    rows.flatMap((row) =>
      pick(row).map((line) => `- ${row.desktop}, ${row.workload}, ${line}`),
    );
  const ended = list((row) => row.ended);
  const restarted = list((row) => row.restarted);
  const throttled = list((row) => row.throttled);
  return [
    ...(ended.length === 0
      ? []
      : [
          [
            "### Lasting processes that ended over the window",
            "",
            "Each process that had run 90 s or more when the window began and was gone at its end, by user and program (and Chromium process type): a helper a desktop let go of does less work than one kept.",
            "",
            ...ended,
          ].join("\n"),
        ]),
    ...(restarted.length === 0
      ? []
      : [
          [
            "### Lasting processes that started again over the window",
            "",
            "Each of those, of the session's user and not a Chromium helper, whose command line ran again under a new process: a crash and restart, or a service that quits when idle and is started on demand. Not refused.",
            "",
            ...restarted,
          ].join("\n"),
        ]),
    ...(throttled.length === 0
      ? []
      : [
          [
            "### crux's CPUs throttled for heat",
            "",
            "Intel's thermal throttle events over a stretch, every CPU's summed (one package event counts once per CPU). Not refused.",
            "",
            ...throttled,
          ].join("\n"),
        ]),
  ];
};

/** Each run whose desktop was still busy when the settle began. */
const notQuiet = (rows: readonly Row[]): string[] => {
  const busy = rows.flatMap((row) =>
    row.notQuiet.map((line) => `- ${row.desktop}, ${row.workload}, ${line}`),
  );
  return busy.length === 0
    ? []
    : [
        [
          "### Desktops that never went quiet before the settle",
          "",
          "Each run whose guest still used half a core or more over 10 seconds, 2 minutes after its desktop was up: its settle began while it still worked, where the others' began once they were quiet.",
          "",
          ...busy,
        ].join("\n"),
      ];
};

/** What the apps already open did while each later one launched: a
 * desktop that hid them spared them the work of drawing. */
const launchNeighbors = (rows: readonly Row[]): string[] =>
  rows.some((row) => row.neighbors.length > 0)
    ? [
        [
          "### Apps already open while another launched",
          "",
          "Each app's page's visibility over a later app's timed launch (each run's distinct sequence), and its animation frame callbacks in a second right after it: a hidden page does no drawing while the new app starts, a visible one may reflow and draw. Not compared.",
          "",
          "| Desktop | Workload | Launch | App open | Visibility | Frames in a second after |",
          "| --- | --- | --- | --- | --- | --- |",
          ...rows.flatMap((row) =>
            row.neighbors.map(
              ({ app, frames, launch, shown }) =>
                `| ${row.desktop} | ${row.workload} | ${launch} | ${app} | ${shown} | ${frames === undefined ? "none read" : `${String(frames[0])}–${String(frames[1])}`} |`,
            ),
          ),
        ].join("\n"),
      ]
    : [];

/** crux's heat and clocks at the window's ends: a hot card or CPU runs
 * slower, and a run held back for heat or power is refused above. */
const heatTable = (rows: readonly Row[]): string[] =>
  rows.some((row) => row.heat !== undefined)
    ? [
        [
          "### Heat and clocks on crux",
          "",
          "The card's temperature, shader clock and power state, and crux's CPU packages' temperature, at the window's start and end over the runs (read outside it). Not compared.",
          "",
          "| Desktop | Workload | Card | Shader clock | Power states | CPU packages |",
          "| --- | --- | --- | --- | --- | --- |",
          ...rows.flatMap(({ desktop, heat, workload }) =>
            heat === undefined
              ? []
              : [
                  `| ${desktop} | ${workload} | ${String(heat.gpuC[0])}–${String(heat.gpuC[1])} °C | ${String(heat.smMhz[0])}–${String(heat.smMhz[1])} MHz | ${heat.pstates.join(", ")} | ${String(heat.cpuC[0])}–${String(heat.cpuC[1])} °C |`,
                ],
          ),
        ].join("\n"),
      ]
    : [];

/** What crux's disks, network and ARC did over the window. */
const hostIoTable = (rows: readonly Row[]): string[] =>
  rows.some((row) => row.hostIo !== undefined)
    ? [
        [
          "### crux's disks and network",
          "",
          "What crux's pools read and wrote, its network card and WireGuard tunnels carried, and its ARC hit and missed over the window, medians. Not compared, nor held against a run: the card's traffic holds the VM's own, which differs by desktop.",
          "",
          "| Desktop | Workload | Pools read | Pools written | Card | WireGuard | ARC hits | ARC misses |",
          "| --- | --- | --- | --- | --- | --- | --- | --- |",
          ...rows.flatMap(({ desktop, hostIo, workload }) =>
            hostIo === undefined
              ? []
              : [
                  `| ${desktop} | ${workload} | ${hostIo.readMib.toFixed(1)} MiB | ${hostIo.writtenMib.toFixed(1)} MiB | ${hostIo.cardMib.toFixed(1)} MiB | ${hostIo.wireguardMib.toFixed(1)} MiB | ${hostIo.arcHits === undefined ? "unread" : String(hostIo.arcHits)} | ${hostIo.arcMisses === undefined ? "unread" : String(hostIo.arcMisses)} |`,
                ],
          ),
        ].join("\n"),
      ]
    : [];

/** Every page a run read again, so a launch timed to a later document
 * than its first shows. */
const rereads = (rows: readonly Row[]): string[] => {
  const made = rows.flatMap((row) =>
    row.reread.map((page) => `- ${row.desktop}, ${row.workload}, ${page}`),
  );
  return made.length === 0
    ? []
    : [
        [
          "### Read again",
          "",
          "These pages started a new document while their launch time was read, or within 5 seconds of it, so each was read again on the new document: the launch is timed to the document that held, by the same rule on every desktop. Each is listed by its address before, once per read again.",
          "",
          ...made,
        ].join("\n"),
      ];
};

/** Every page loaded again because its site served another version. */
const variantReloads = (rows: readonly Row[]): string[] => {
  const made = rows.flatMap((row) =>
    row.variantReloads.map(
      (page) => `- ${row.desktop}, ${row.workload}, ${page}`,
    ),
  );
  return made.length === 0
    ? []
    : [
        [
          "### Loaded again for another version",
          "",
          "GitHub now and then serves a visitor another version of a page. A page that came in another version than the usual was loaded again, after the launch was timed and before the settle, by the same rule on every desktop, so each desktop held the same version over the window. That run's browser launch, timed on the version that came first, is left out of its figure, so that cell counts fewer runs and can't be marked ≠ below 5; its first paint (Hacker News), which loaded beside that version, is kept; the window held the usual version. Each is listed once per load.",
          "",
          ...made,
        ].join("\n"),
      ];
};

/** The commit the runs' code came from and Domicile's engine, its package
 * and build: the line a summary starts with. */
export const provenance = (rows: readonly Row[]): string => {
  const commits = [...new Set(rows.flatMap((row) => row.commits))].toSorted();
  const domicile = rows.filter((row) => row.desktop.startsWith(DOMICILE));
  const engines = [
    ...new Set(
      domicile.flatMap((row) =>
        row.binaries.filter((binary) => binary.startsWith("domicile-engine-")),
      ),
    ),
  ].toSorted();
  const builds = [
    ...new Set(domicile.flatMap((row) => row.engineBuilds)),
  ].toSorted();
  return `${commits.length === 1 ? "Commit" : "Commits"} ${commits.join(", ") || "unrecorded"}. Domicile's engine: ${engines.join(", ") || "unrecorded"}, ${builds.join(", ") || "unrecorded"} build.`;
};

/** The summary as markdown tables: the median over the runs, then its
 * range. */
export const markdown = (
  rows: readonly Row[],
  expected?: number,
  desktops?: readonly string[],
  stopped: readonly string[] = [],
  jobResult?: string,
): string => {
  const tabled = (
    title: string,
    value: (row: Row) => Spread | undefined,
    unit: string,
    note?: string,
    harness?: (row: Row) => number | undefined,
    compare = true,
    apart: Apart = undefined,
    // Only drawing grows with a page's area: whole-VM memory and CPU hardly
    // do, so a smaller page excuses no gap there.
    areaScaled = false,
  ) =>
    table(
      rows,
      title,
      value,
      unit,
      note,
      expected,
      tally,
      harness,
      compare,
      false,
      apart,
      areaScaled,
    );
  const tally: Tally = { smallerMarked: 0, tables: [] };
  const harnessMib = (row: Row) => row.harness?.pssMib;
  const tables = [
    tabled(
      "Memory in use (whole VM)",
      (row) => row.usedMib,
      " MiB",
      `${USED} ${INDEXERS} ${DOMICILE_LEANS}`,
      harnessMib,
    ),
    tabled(
      "Peak memory in use (whole VM)",
      (row) => row.peakMib,
      " MiB",
      `${PEAK} ${DOMICILE_LEANS}`,
      harnessMib,
    ),
    tabled(
      "Memory growth over the window",
      (row) => row.driftMib,
      " MiB",
      `${GROWTH} ${INDEXERS} ${DOMICILE_LEANS}`,
    ),
    tabled(
      "Session processes (PSS)",
      (row) => row.sessionPssMib,
      " MiB",
      `${SESSION_READ} ${SESSION} ${SESSION_LEAN} ${INDEXERS} ${DOMICILE_LEANS}`,
    ),
    ...(rows.some((row) => row.sessionOwnMib !== undefined)
      ? [
          tabled(
            "Session processes, less files (PSS)",
            (row) => row.sessionOwnMib,
            " MiB",
            `${SESSION_READ} ${SESSION_OWN} ${SESSION} ${INDEXERS} ${DOMICILE_LEANS}`,
          ),
        ]
      : []),
    tabled(
      "CPU, less the harness's own (% of one core)",
      (row) => row.cpuPercent,
      "%",
      `${INDEXERS} The guest's CPU only: on a GPU run, virgl's translation of each desktop's GL on the host is in QEMU's CPU on the host, below. The harness's own cgroup's CPU (its sampler, page-work readers and the apps' root parents) is taken out run by run; what the sampler slows in the processes it reads stays in theirs. A run that didn't record it keeps it, and its row is compared past the harness's difference instead. ${DOMICILE_LEANS}`,
      (row) => (row.cpuHoldsHarness ? row.harness?.cpuPercent : 0),
    ),
    tabled(
      "Load average (1 min)",
      (row) => row.load1,
      "",
      "Not compared: a count of waiting tasks, which the harness's own work adds to.",
      undefined,
      false,
    ),
    ...(rows.some((row) => row.stealPercent !== undefined)
      ? [
          tabled(
            "CPU the host took for its other work (steal, % of one core)",
            (row) => row.stealPercent,
            "%",
            "The host's, not the desktop's: not compared.",
            undefined,
            false,
          ),
        ]
      : []),
    ...(rows.some((row) => row.host !== undefined)
      ? [
          tabled(
            "GPU memory (read on the host)",
            (row) => row.host?.gpuMib,
            " MiB",
            `The card's memory QEMU holds for the guest, read on the host beside each sample: each run's median, to whole MiB. QEMU's virgl allocates host GL objects for each guest GL context, so a desktop with more GL clients holds more here than its GL use alone would on bare metal. ${VIRGL_LEAN}`,
            undefined,
            true,
            "virgl",
            true,
          ),
          tabled(
            "QEMU's CPU on the host (% of one core)",
            (row) => row.host?.qemuCpuPercent,
            "%",
            `The guest's own CPU (KVM runs it in QEMU's threads) plus what QEMU does for it on the host: virgl's translation of its GL, its devices. ${VIRGL_LEAN} ${DOMICILE_LEANS}`,
            (row) => row.harness?.cpuPercent,
            true,
            "virgl",
            true,
          ),
        ]
      : []),
    ...measureTables(rows, expected, tally),
  ];
  return [
    "Each cell is the median over the runs (of an even count, the mean of the middle two), then the lowest and highest run. ≠: the cell differs from Domicile's in the same workload by more than chance and noise: 5 runs or more each, ranges apart by more than a rounding step (the figures are rounded run by run), medians further apart than the wider range plus that step (in tables of the whole VM's memory but its growth, and of QEMU's host CPU, plus the two desktops' difference in the harness's own cost too; the guest's CPU table has the harness's CPU taken out instead) and by more than 1% of the larger. ≈: no difference called, whichever median is lower.",
    ...chance(rows, expected, desktops, stopped, jobResult),
    ...headline(tally, rows),
    ...harnessCost(rows),
    ...restOfHost(rows),
    ...heatTable(rows),
    ...hostIoTable(rows),
    ...hostWarnings(rows),
    ...gpuContexts(rows),
    ...rereads(rows),
    ...editorExtensions(rows),
    ...editorProcesses(rows),
    ...stalls(rows),
    ...endedProcesses(rows),
    ...variantReloads(rows),
    ...notQuiet(rows),
    ...launchNeighbors(rows),
    ...pageWork(rows),
    ...pageAreas(rows),
    ...tables,
    programTables(rows),
    ...threadTables(rows),
    hardware(rows),
  ].join("\n\n");
};

/** How often two alike desktops' ranges miss each other with n runs each:
 * 2 / C(2n, n). */
const chanceOfGap = (runs: number): number => {
  let ways = 1;
  for (let k = 1; k <= runs; k++) {
    ways = (ways * (runs + k)) / k;
  }
  return 2 / ways;
};
