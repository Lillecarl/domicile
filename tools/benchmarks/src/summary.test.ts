import { describe, expect, test } from "bun:test";

import {
  markdown,
  parseRun,
  provenance,
  summarize,
  unpublishable,
} from "./summary";

const sample = (busyTicks: number, totalTicks: number, usedKib: number) => ({
  busyTicks,
  harnessCgroup: "/system.slice/backdoor.service",
  harnessUsec: 0,
  load1: 0.5,
  pssKib: usedKib - 1024,
  sessionPssKib: usedKib - 2048,
  totalTicks,
  usedKib,
});

const run = (desktop: string, workload: string, usedKib: number) => ({
  animations: {},
  attempt: 1,
  browserPages: {},
  clockSyscalls: 0,
  clocksource: "kvm-clock",
  commit: "e23a71c9",
  content: {},
  cores: 4,
  cpu: "QEMU Virtual CPU",
  desktop,
  editorProcesses: [] as string[],
  engineBuild: desktop.startsWith("domicile") ? "official" : null,
  extensionFailures: [] as string[],
  extensions: [] as string[],
  focus: { after: [] as string[], before: [] as string[] },
  gpuFeatures: {},
  harness: { cpuPercent: 0, pssMib: 0 },
  harnessProcesses: ["bash"],
  hostWarnings: [],
  kernelRelease: "7.3.7",
  measures: {},
  outputs: [] as string[],
  pageWork: {
    browser: { TaskDuration: 0.1 },
    editor: { TaskDuration: 0.1 },
    slack: { TaskDuration: 0.1 },
  } as Record<string, Record<string, number>>,
  policyWatched: {} as Record<string, boolean>,
  processChanges: {
    ended: [] as string[],
    restarted: [] as string[],
    services: [] as string[],
  },
  raw: {
    framesInASecond: {},
    slackDialogsBeforeWindow: [] as string[],
    slackSignIn: { dialogsClosed: [] as string[] },
  },
  reread: [] as string[],
  run: 1,
  samples: [sample(0, 1000, usedKib), sample(250, 2000, usedKib)],
  settings: { intervalSeconds: 10, settleSeconds: 120, windowSeconds: 300 },
  stalls: [],
  stepTicks: {},
  targetsAfter: [] as string[],
  top: [{ name: "sway", pssKib: 10_240 }],
  upTicks: { stealTicks: 0, totalTicks: 0 },
  viewports: {},
  workflowRun: 1,
  workload,
});

describe("parseRun", () => {
  test("reads a run the VM wrote", () => {
    expect(parseRun(JSON.stringify(run("sway", "rest", 4096))).desktop).toBe(
      "sway",
    );
  });

  test("throws on a sample that read no process's memory", () => {
    const bad = run("sway", "rest", 4096);
    bad.samples[0] = { ...sample(0, 1000, 4096), pssKib: 0 };
    expect(() => parseRun(JSON.stringify(bad))).toThrow();
  });

  test("throws on a run with no samples", () => {
    expect(() =>
      parseRun(JSON.stringify({ ...run("sway", "rest", 4096), samples: [] })),
    ).toThrow();
  });
});

describe("summarize", () => {
  test("keeps desktops as they came and adds apps step by step", () => {
    const rows = summarize(
      [
        ["domicile", "chat-web-and-editor"],
        ["sway", "web"],
        ["domicile", "web"],
        ["sway", "rest"],
        ["domicile", "rest"],
        ["domicile", "chat-and-web"],
      ].map(([desktop = "", workload = ""]) => run(desktop, workload, 4096)),
    );
    expect(rows.map((row) => `${row.desktop} ${row.workload}`)).toEqual([
      "domicile rest",
      "domicile web",
      "domicile chat-and-web",
      "domicile chat-web-and-editor",
      "sway rest",
      "sway web",
    ]);
  });

  test("takes CPU as cores busy over the window", () => {
    const [row] = summarize([run("sway", "rest", 4096)]);
    // 250 of 1000 ticks busy on 4 cores is one core.
    expect(row?.cpuPercent.median).toBe(100);
  });

  test("takes the median run and the range", () => {
    const [row] = summarize([
      run("sway", "rest", 3072),
      run("sway", "rest", 5120),
      run("sway", "rest", 4096),
    ]);
    expect(row?.usedMib).toEqual({ max: 5, median: 4, min: 3, runs: 3 });
  });

  test("takes steal apart from busy, when the runs read it", () => {
    const stolen = {
      ...run("sway", "rest", 4096),
      samples: [
        { ...sample(0, 1000, 4096), stealTicks: 0 },
        { ...sample(250, 2000, 4096), stealTicks: 125 },
      ],
    };
    const [row] = summarize([stolen]);
    expect(row?.cpuPercent.median).toBe(100);
    // 125 of 1000 ticks on 4 cores is half a core.
    expect(row?.stealPercent?.median).toBe(50);
    expect(markdown([row].flatMap((r) => (r ? [r] : [])))).toContain("steal");
    expect(summarize([run("sway", "rest", 4096)])[0]?.stealPercent).toBe(
      undefined,
    );
  });

  test("takes the session's file-backed PSS out, when every sample read it", () => {
    const split = (file: number) => ({
      ...sample(0, 1000, 4096),
      sessionPssSplitKib: { anon: 1024, file, shmem: 1024 },
    });
    const read = {
      ...run("sway", "rest", 4096),
      samples: [split(8192), split(4096)],
    };
    const [row] = summarize([read]);
    expect(row?.sessionOwnMib?.median).toBe(2);
    expect(markdown([row].flatMap((r) => (r ? [r] : [])))).toContain(
      "less files",
    );
    const partly = {
      ...run("sway", "rest", 4096),
      samples: [split(8192), sample(0, 1000, 4096)],
    };
    expect(summarize([partly])[0]?.sessionOwnMib).toBe(undefined);
  });

  test("keeps desktops and workloads apart", () => {
    expect(
      summarize([run("sway", "rest", 4096), run("gnome", "rest", 4096)]),
    ).toHaveLength(2);
  });
});

describe("host measures", () => {
  // QEMU's CPU and its share of the host's GPU, read on the host.
  const withHost = (desktop: string) => ({
    ...run(desktop, "rest", 4096),
    hostTicksPerSecond: 100,
    samples: [
      {
        ...sample(0, 1000, 4096),
        host: { gpuMib: 100, gpuPercent: 10, qemuTicks: 0, seconds: 0 },
      },
      {
        ...sample(250, 2000, 4096),
        host: { gpuMib: 300, gpuPercent: 30, qemuTicks: 1500, seconds: 10 },
      },
    ],
  });

  test("takes QEMU's CPU from its ticks over the window", () => {
    const [row] = summarize([withHost("sway")]);
    // 1500 ticks at 100 a second over 10 seconds is one and a half cores.
    expect(row?.host?.qemuCpuPercent.median).toBe(150);
  });

  test("takes the GPU memory's median", () => {
    const [row] = summarize([withHost("sway")]);
    expect(row?.host?.gpuMib.median).toBe(200);
  });

  test("leaves them out of runs measured without a GPU", () => {
    const [row] = summarize([run("sway", "rest", 4096)]);
    expect(row?.host).toBeUndefined();
    expect(markdown([row].filter((r) => r !== undefined))).not.toContain(
      "GPU memory",
    );
  });

  test("throws on a group that mixes the two", () => {
    expect(() =>
      summarize([withHost("sway"), run("sway", "rest", 4096)]),
    ).toThrow();
  });

  test("tables them", () => {
    expect(markdown(summarize([withHost("sway")]))).toContain(
      "| sway | 200 MiB (200–200) |",
    );
  });

  test("leaves out the GPU's instant readings: only the window's average is busy", () => {
    expect(markdown(summarize([withHost("sway")]))).not.toContain(
      "% busy, read on the host",
    );
  });
});

describe("fewer runs", () => {
  test("says how many runs a group with fewer than the others stands on", () => {
    const table = markdown(
      summarize([
        run("sway", "rest", 4096),
        { ...run("sway", "rest", 4096), run: 2 },
        run("gnome", "rest", 4096),
      ]),
    );
    expect(table).toContain("| gnome | 4 MiB (4–4) [1 of 2 runs] |");
    expect(table).toContain("| sway | 4 MiB (4–4) |");
  });
});

describe("rereads", () => {
  test("lists every page a run read again", () => {
    const table = markdown(
      summarize([
        {
          ...run("sway", "chat-and-web", 4096),
          reread: ["https://news.ycombinator.com/"],
        },
      ]),
    );
    expect(table).toContain("### Read again");
    expect(table).toContain(
      "- sway, chat-and-web, run 1: https://news.ycombinator.com/",
    );
  });

  test("counts a run with apps and no re-read record as incomplete", () => {
    const { reread: _, ...older } = run("sway", "chat-and-web", 4096);
    expect(markdown(summarize([older]))).toContain(
      "whether a launch was timed on its page's last document",
    );
  });

  test("says nothing when no page was read again", () => {
    expect(
      markdown(summarize([run("sway", "chat-and-web", 4096)])),
    ).not.toContain("### Read again");
  });
});

describe("markdown", () => {
  test("gives a row per desktop and a column per workload", () => {
    const table = markdown(
      summarize([run("sway", "rest", 4096), run("sway", "apps", 8192)]),
    );
    expect(table).toContain("| Desktop | rest | apps |");
    expect(table).toContain("| sway | 4 MiB (4–4) | 8 MiB (8–8) |");
  });
});

describe("busiest threads", () => {
  const busy = (threads: { cpuPercent: number; name: string }[]) => ({
    ...run("domicile", "rest", 4096),
    threads,
  });

  test("tables each group's threads by their median run", () => {
    const table = markdown(
      summarize([
        busy([{ cpuPercent: 3, name: "bun/bun" }]),
        busy([{ cpuPercent: 1, name: "bun/bun" }]),
        // A run where the thread spent nothing counts as nothing.
        busy([]),
      ]),
    );
    expect(table).toContain("#### domicile, rest");
    expect(table).toContain("| bun/bun | 1% |");
  });

  test("leaves them out when no run read them", () => {
    expect(markdown(summarize([run("sway", "rest", 4096)]))).not.toContain(
      "Busiest threads",
    );
  });
});

describe("biggest programs", () => {
  const holding = (top: { name: string; pssKib: number }[]) => ({
    ...run("domicile", "rest", 4096),
    top,
  });

  test("tables each group's programs by their median run, in MiB", () => {
    const table = markdown(
      summarize([
        holding([{ name: "bun", pssKib: 3072 }]),
        holding([{ name: "bun", pssKib: 1024 }]),
        // A run where the program held nothing counts as nothing.
        holding([]),
      ]),
    );
    expect(table).toContain(
      "### Biggest programs (PSS, each program's median over the runs",
    );
    expect(table).toContain("| bun | 1 MiB |");
  });

  test("puts the biggest first", () => {
    const table = markdown(
      summarize([
        holding([
          { name: "small", pssKib: 1024 },
          { name: "big", pssKib: 4096 },
        ]),
      ]),
    );
    expect(table.indexOf("| big |")).toBeLessThan(table.indexOf("| small |"));
  });
});

describe("memory over the window", () => {
  test("takes the peak and the drift from first to last sample", () => {
    const growing = {
      ...run("sway", "rest", 4096),
      samples: [
        sample(0, 1000, 4096),
        sample(100, 2000, 10_240),
        sample(250, 3000, 6144),
      ],
    };
    const [row] = summarize([growing]);
    expect(row?.peakMib.median).toBe(10);
    expect(row?.driftMib.median).toBe(2);
  });
});

describe("measures", () => {
  const measured = (measures: Record<string, number>) => ({
    ...run("sway", "chat-and-web", 4096),
    measures,
  });

  test("takes each one's median and range across runs", () => {
    const [row] = summarize([
      measured({ frameRate: 50 }),
      measured({ frameRate: 60 }),
      measured({ frameRate: 40 }),
    ]);
    expect(row?.measures.frameRate).toEqual({
      max: 60,
      median: 50,
      min: 40,
      runs: 3,
    });
  });

  test("throws on a group where some runs lack one", () => {
    expect(() =>
      summarize([measured({ frameRate: 50 }), measured({})]),
    ).toThrow();
  });

  test("throws on a measure it has no title for", () => {
    expect(() => markdown(summarize([measured({ bogus: 1 })]))).toThrow();
  });

  test("tables each one under its title", () => {
    expect(markdown(summarize([measured({ frameRate: 58 })]))).toContain(
      "| sway | 58 /s (58–58) |",
    );
  });

  test("tables the frames presented beside the frame callbacks", () => {
    const table = markdown(
      summarize([measured({ frameRate: 58, presentedFrameRate: 57.5 })]),
    );
    expect(table).toContain("Frames put on screen per second");
    expect(table).toContain("| sway | 57.5 /s (57.5–57.5) |");
  });
});

describe("runs asked for", () => {
  test("says a group stands on fewer runs than were asked for", () => {
    expect(markdown(summarize([run("sway", "rest", 4096)]), 3)).toContain(
      "| sway | 4 MiB (4–4) [1 of 3 runs] |",
    );
  });
});

describe("what each ran on", () => {
  const on = (desktop: string, cpu: string) => ({
    ...run(desktop, "rest", 4096),
    cpu,
    outputs: ["1920x1080 @ 60 Hz"],
    viewports: { browser: [640, 1000] as [number, number] },
  });

  test("tables each group's CPU, outputs and page sizes", () => {
    const table = markdown(summarize([on("sway", "EPYC")]));
    expect(table).toContain(
      "| sway | rest | EPYC | – | – | – | – | 1920x1080 @ 60 Hz | browser 640x1000 |",
    );
    expect(table).not.toContain("different CPUs");
  });

  test("flags runs on different CPUs", () => {
    expect(
      markdown(summarize([on("sway", "EPYC"), on("gnome", "Xeon")])),
    ).toContain("**The runs ran on 2 different CPUs.**");
  });
});

describe("against Domicile", () => {
  const runs = (desktop: string, kibs: readonly number[]) =>
    kibs.map((kib, index) => ({
      ...run(desktop, "rest", kib),
      run: index + 1,
    }));

  test("calls no difference below 5 runs, however far apart", () => {
    const table = markdown(
      summarize([
        run("domicile", "rest", 4096),
        run("sway", "rest", 4096),
        run("gnome", "rest", 8192),
      ]),
    );
    expect(table).toContain("| sway | 4 MiB (4–4) ≈ |");
    expect(table).toContain("| gnome | 8 MiB (8–8) ≈ |");
    expect(table).toContain("| domicile | 4 MiB (4–4) |");
  });

  test("calls no gap of one rounding step", () => {
    const table = markdown(
      summarize([
        ...runs("domicile", [11_264, 11_264, 11_264, 11_264, 11_264]),
        ...runs("gnome", [12_288, 12_288, 12_288, 12_288, 12_288]),
      ]),
    );
    expect(table).toContain("| gnome | 12 MiB (12–12) ≈ |");
  });

  test("calls a difference only past chance and noise", () => {
    const table = markdown(
      summarize([
        ...runs("domicile", [4096, 5120, 6144, 5120, 5120]),
        // Ranges apart, medians 7 MiB apart, wider range 2 MiB: differs.
        ...runs("gnome", [12_288, 13_312, 12_288, 12_288, 12_288]),
        // Ranges apart, but medians 2 MiB apart against a 4 MiB range.
        ...runs("sway", [7168, 7168, 11_264, 7168, 7168]),
      ]),
    );
    expect(table).toContain("| gnome | 12 MiB (12–13) ≠ |");
    expect(table).toContain("| sway | 7 MiB (7–11) ≈ |");
  });

  // GPU busy: a drawing measure, which grows with the page's area.
  const sized = (desktop: string, busy: readonly number[], width: number) =>
    runs(desktop, [4096, 4096, 4096, 4096, 4096]).map((r, index) => ({
      ...r,
      measures: { gpuBusyPercent: busy[index] ?? 0 },
      viewports: { browser: [width, 1000] as [number, number] },
    }));

  test("marks a difference where Domicile's page was smaller", () => {
    const table = markdown(
      summarize([
        // 10% less page; 10.8% scaled to the other's area is 12%, no
        // longer ahead of 12.
        ...sized("domicile", [10.8, 10.8, 10.8, 10.8, 10.8], 900),
        ...sized("gnome", [12, 12, 12, 12, 12], 1000),
      ]),
    );
    expect(table).toContain("| gnome | 12% (12–12) ≈† |");
    expect(table).toContain(
      "†: the ranges differ, but the desktop that came out ahead had a smaller page",
    );
    expect(table).toContain("the smaller page may explain the gap (≈†)");
  });

  test("holds frame rate to the browser's page alone", () => {
    // Slack's page 10% smaller, the browser's the same: a smaller Slack
    // page explains nothing about the browser page's frame rate.
    const framed = (desktop: string, rate: number, slack: number) =>
      runs(desktop, [4096, 4096, 4096, 4096, 4096]).map((r) => ({
        ...r,
        measures: { frameRate: rate },
        viewports: {
          browser: [1000, 1000] as [number, number],
          slack: [slack, 1000] as [number, number],
        },
      }));
    const table = markdown(
      summarize([...framed("domicile", 66, 900), ...framed("gnome", 60, 1000)]),
    );
    expect(table).toContain("| gnome | 60 /s (60–60) ≠ |");
  });

  test("holds whole-desktop GPU busy to every page summed", () => {
    // Slack's page 10% smaller, the browser's the same: 5% less drawn in
    // all, which 10% against 12% is more than (10.5% scaled).
    const both = (desktop: string, busy: number, slack: number) =>
      runs(desktop, [4096, 4096, 4096, 4096, 4096]).map((r) => ({
        ...r,
        measures: { gpuBusyPercent: busy },
        viewports: {
          browser: [1000, 1000] as [number, number],
          slack: [slack, 1000] as [number, number],
        },
      }));
    const table = markdown(
      summarize([...both("domicile", 10, 900), ...both("gnome", 12, 1000)]),
    );
    expect(table).toContain("| gnome | 12% (12–12) ≠ |");
  });

  test("calls a gap bigger than the smaller page explains", () => {
    const table = markdown(
      summarize([
        ...sized("domicile", [4, 5, 6, 5, 5], 900),
        ...sized("gnome", [12, 13, 12, 12, 12], 1000),
      ]),
    );
    expect(table).toContain("| gnome | 12% (12–13) ≠ |");
  });

  test("excuses no whole-VM memory gap by a smaller page", () => {
    const table = markdown(
      summarize([
        ...runs("domicile", [10_240, 10_240, 10_240, 10_240, 10_240]).map(
          (r) => ({
            ...r,
            viewports: { browser: [900, 1000] as [number, number] },
          }),
        ),
        ...runs("gnome", [12_288, 12_288, 12_288, 12_288, 12_288]).map((r) => ({
          ...r,
          viewports: { browser: [1000, 1000] as [number, number] },
        })),
      ]),
    );
    expect(table).toContain("| gnome | 12 MiB (12–12) ≠ |");
  });

  test("counts drawing in software with the rest", () => {
    const rated = (desktop: string, rates: readonly number[]) =>
      runs(desktop, [4096, 4096, 4096, 4096, 4096]).map((r, index) => ({
        ...r,
        measures: { frameRate: rates[index] ?? 0 },
      }));
    const table = markdown(
      summarize([
        ...rated("domicile", [60, 60, 60, 60, 60]),
        ...rated("gnome", [30, 30, 31, 30, 30]),
      ]),
    );
    expect(table).not.toContain("cells of drawing on the card");
  });

  test("counts drawing on the card apart, as virgl leans", () => {
    const rated = (desktop: string, rates: readonly number[]) =>
      runs(desktop, [4096, 4096, 4096, 4096, 4096]).map((r, index) => ({
        ...r,
        // A GPU run: virgl drew it.
        hostTicksPerSecond: 100,
        measures: { frameRate: rates[index] ?? 0 },
        samples: r.samples.map((one, at) => ({
          ...one,
          host: {
            gpuMib: 100,
            gpuPercent: 10,
            qemuTicks: at * 1000,
            seconds: at * 10,
          },
        })),
      }));
    const table = markdown(
      summarize([
        ...rated("domicile", [60, 60, 60, 60, 60]),
        ...rated("gnome", [30, 30, 31, 30, 30]),
      ]),
    );
    expect(table).toContain("| gnome | 30 /s (30–31) ≠ |");
    expect(table).toContain(
      "Nor, on a GPU run, the cells of drawing on the card, where virgl leans toward Domicile",
    );
    expect(table).toContain(
      "- Animation frame callbacks per second (requestAnimationFrame) of an animated page: Domicile ahead in 1, behind in 0, of 1.",
    );
  });

  test("still calls a loss by the desktop with the smaller page", () => {
    const table = markdown(
      summarize([
        ...sized("domicile", [12, 13, 12, 12, 12], 900),
        ...sized("gnome", [4, 5, 6, 5, 5], 1000),
      ]),
    );
    expect(table).toContain("| gnome | 5% (4–6) ≠ |");
  });

  test("calls no memory difference within the harness's own", () => {
    const table = markdown(
      summarize([
        ...runs("domicile", [4096, 5120, 6144, 5120, 5120]).map((r) => ({
          ...r,
          harness: { cpuPercent: 1, pssMib: 0 },
        })),
        ...runs("gnome", [12_288, 13_312, 12_288, 12_288, 12_288]).map((r) => ({
          ...r,
          harness: { cpuPercent: 1, pssMib: 6 },
        })),
      ]),
    );
    expect(table).toContain("| gnome | 12 MiB (12–13) ≈ |");
    expect(table).toContain("### The test harness's own cost");
  });

  test("tables the harness's CPU over each timed step", () => {
    const table = markdown(
      summarize(
        runs("domicile", [4096, 4096, 4096]).map((r, index) => ({
          ...r,
          harness: { cpuPercent: 1, pssMib: 0 },
          stepHarness: {
            "launch slack": { cpuSeconds: 0.5 + index * 0.1, seconds: 10 },
          },
        })),
      ),
    );
    expect(table).toContain("| domicile | rest | launch slack | 6% |");
  });
});

describe("editor extensions", () => {
  const editing = (desktop: string, extensions: string[]) => ({
    ...run(desktop, "chat-web-and-editor", 4096),
    extensions,
  });

  test("says nothing when every editor activated the same", () => {
    expect(
      markdown(
        summarize([
          editing("sway", ["a", "b"]),
          editing("domicile", ["b", "a"]),
        ]),
      ),
    ).not.toContain("Editor extensions differ");
  });

  test("flags editors that activated different ones", () => {
    const table = markdown(
      summarize([editing("sway", ["a", "b"]), editing("domicile", ["a"])]),
    );
    expect(table).toContain("**VSCodium activated different extensions");
    expect(table).toContain("- domicile, chat-web-and-editor: a");
  });
});

describe("programs", () => {
  test("lists each group's packages and Domicile's engine build", () => {
    const table = markdown(
      summarize([
        {
          ...run("domicile", "rest", 4096),
          binaries: ["domicile-engine-d8e9843"],
          engineBuild: "official",
        },
      ]),
    );
    expect(table).toContain("domicile-engine-d8e9843, engine build: official");
  });
});

describe("too few runs", () => {
  const runs = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      ...run("sway", "rest", 4096),
      run: index + 1,
    }));

  test("warns that 3 runs can't call a difference", () => {
    expect(markdown(summarize(runs(3)))).toContain(
      "ranges that don't meet 1 time in 10",
    );
  });

  test("says nothing at 5 runs", () => {
    expect(markdown(summarize(runs(5)))).not.toContain("Too few runs");
  });
});

describe("not for publishing", () => {
  test("says a run drawn in software isn't results", () => {
    expect(markdown(summarize([run("sway", "rest", 4096)]))).toContain(
      "**Not results to publish: Drawn in software",
    );
  });

  test("says a run on the checked engine isn't results", () => {
    expect(
      markdown(
        summarize([
          { ...run("domicile", "rest", 4096), engineBuild: "checked" },
        ]),
      ),
    ).toContain("the checked build (DCHECKs, no PGO) is slower");
  });
});

describe("Electron host warnings", () => {
  test("lists them and says the results aren't to publish", () => {
    const table = markdown(
      summarize([
        {
          ...run("domicile", "chat-and-web", 4096),
          hostWarnings: ["electron-host: Slack reached for app.dock"],
        },
      ]),
    );
    expect(table).toContain("### Electron host warnings");
    expect(table).toContain("- `electron-host: Slack reached for app.dock`");
    expect(table).toContain("may have skipped work");
  });

  test("calls 5 clean GPU runs publishable", () => {
    const heat = {
      cpuPackageC: [50],
      cpuThrottleCount: 0,
      gpus: [
        {
          clockEventReasons: "0x0000000000000001",
          gpuTempC: "41",
          pstate: "P8",
          smClockMhz: "210",
        },
      ],
    };
    const hostRecords = {
      backupImported: false,
      io: {
        arcHits: 0,
        arcMisses: 0,
        netCardBytes: 0,
        pools: {},
        wireguardBytes: 0,
      },
      thermal: { end: heat, start: heat },
    };
    const clean = () =>
      Array.from({ length: 5 }, (_, index) => ({
        ...run("domicile", "rest", 4096),
        drawnOnCard: { "--type=gpu-process": true },
        hostTicksPerSecond: 100,
        otherLoad: {
          run: {
            alwaysOnCpuSeconds: 30,
            ...hostRecords,
            camerasRunning: false,
            changed: [],
            comeAndGoneCpuSeconds: 0,
            cpuPolicies: ["policy0/scaling_governor=powersave"],
            gpuEpoch: 1,
            gpuSamples: 1800,
            hostBusySeconds: 240,
            nfsdBytes: 0,
            nfsdCalls: 0,
            otherServicesCpuSeconds: 0,
            othersSmPercentSum: 3600,
            othersVideoPercentSum: 18_000,
            ownCpuSeconds: 60,
            ownUnit: "github-runner-domicile-pr.service",
            pausedRunning: [] as string[],
            seconds: 1800,
            services: [],
            sessionsSmPercentSum: 0,
            units: {},
            userCpuSeconds: 0,
            zfsBusy: [],
          },
          steps: {},
          window: {
            alwaysOnCpuSeconds: 5,
            ...hostRecords,
            camerasRunning: false,
            changed: [],
            comeAndGoneCpuSeconds: 0,
            gpuEpoch: 1,
            gpuSamples: 300,
            hostBusySeconds: 40,
            nfsdBytes: 0,
            nfsdCalls: 0,
            otherServicesCpuSeconds: 0,
            othersSmPercentSum: 600,
            othersVideoPercentSum: 3000,
            ownCpuSeconds: 10,
            ownUnit: "github-runner-domicile-pr.service",
            pausedRunning: [] as string[],
            seconds: 300,
            services: [],
            sessionsSmPercentSum: 0,
            units: {},
            userCpuSeconds: 0,
            zfsBusy: [],
          },
        },
        raw: {
          ...run("domicile", "rest", 4096).raw,
          gpuBusy: { samples: 300, smSamples: 300 },
        },
        ref: "refs/heads/main",
        run: index + 1,
        samples: [
          {
            ...sample(0, 1000, 4096),
            host: { gpuMib: 100, gpuPercent: 10, qemuTicks: 0, seconds: 0 },
            stealTicks: 0,
          },
          {
            ...sample(250, 2000, 4096),
            host: { gpuMib: 300, gpuPercent: 30, qemuTicks: 1500, seconds: 10 },
            stealTicks: 0,
          },
        ],
      }));
    const rows = summarize(clean());
    // A GPU run without its whole-run stretch couldn't be checked.
    expect(
      unpublishable(
        summarize(
          clean().map((run) => ({
            ...run,
            otherLoad: {
              steps: run.otherLoad.steps,
              window: run.otherLoad.window,
            },
          })),
        ),
        undefined,
        undefined,
        [],
        "success",
      ).join("\n"),
    ).toContain("Some runs lack a record the checks here read");
    // Nor one without what crux paused, a session's part of the card, or
    // the card's video engines, on any stretch.
    type Window = ReturnType<typeof clean>[number]["otherLoad"]["window"];
    const without = <Kept>(drop: (window: Window) => Kept) =>
      clean().map((run) => ({
        ...run,
        otherLoad: { ...run.otherLoad, window: drop(run.otherLoad.window) },
      }));
    for (const runs of [
      summarize(without(({ pausedRunning: _, ...kept }) => kept)),
      summarize(without(({ sessionsSmPercentSum: _, ...kept }) => kept)),
      summarize(without(({ othersVideoPercentSum: _, ...kept }) => kept)),
      summarize(without(({ thermal: _, ...kept }) => kept)),
      summarize(without(({ io: _, ...kept }) => kept)),
      summarize(without(({ backupImported: _, ...kept }) => kept)),
    ]) {
      expect(runs[0]?.incomplete).toBe(5);
    }
    expect(unpublishable(rows, 5, undefined, [], "success")).toEqual([
      "The desktops asked for weren't given, so none can be shown missing.",
    ]);
    expect(
      unpublishable(rows, 5, ["domicile"], [], "success").toSorted(),
    ).toEqual([
      "No run finished for domicile web, domicile chat-and-web, domicile chat-web-and-editor: a comparison without them is not the one asked for.",
      "Not asked for: console, sway, hyprland, gnome, plasma. A comparison without them is not the whole one.",
    ]);
  });

  test("calls a page whose own work differs between runs unpublishable", () => {
    const withSlack = (index: number, task: number) => ({
      ...run("sway", "chat-and-web", 4096),
      pageWork: { slack: { TaskDuration: task } },
      run: index + 1,
    });
    // 5 s apart passes; more doesn't.
    const even = [0, 5, 0].map((task, index) => withSlack(index, task));
    const uneven = [0.1, 0.1, 88].map((task, index) => withSlack(index, task));
    expect(unpublishable(summarize(even)).join("\n")).not.toContain(
      "task time differed",
    );
    expect(unpublishable(summarize(uneven)).join("\n")).toContain(
      "sway chat-and-web slack: 0.1–88.0 s",
    );
  });

  test("takes the harness's own CPU out of the VM's", () => {
    const base = run("sway", "rest", 4096);
    // 250 of 1000 ticks busy over 4 cores is 100% of one core; the harness
    // used 1 s of the 10 CPU-seconds (2.5 s on each of 4 cores) the 1000
    // ticks, at 100 a second, span.
    const first = { ...sample(0, 1000, 4096), harnessUsec: 5_000_000 };
    const second = { ...sample(250, 2000, 4096), harnessUsec: 6_000_000 };
    const [row] = summarize([{ ...base, samples: [first, second] }]);
    expect(row?.cpuPercent.median).toBe(60);
    const { harnessUsec: _, ...older } = second;
    expect(
      summarize([{ ...base, samples: [first, older] }])[0]?.incomplete,
    ).toBe(1);
    const backwards = { ...second, harnessUsec: 1 };
    expect(() => summarize([{ ...base, samples: [first, backwards] }])).toThrow(
      "went backwards",
    );
    // Most of the busy time, and more by the exact count: none, not less.
    const most = { ...second, harnessUsec: 5_000_000 + 11_000_000 };
    expect(
      summarize([{ ...base, samples: [first, most] }])[0]?.cpuPercent.median,
    ).toBe(0);
  });

  test("compares CPU past the harness only for runs that keep it", () => {
    const at = (
      desktop: string,
      busy: number,
      harness: number,
      read: boolean,
    ) => {
      const base = run(desktop, "rest", 4096);
      const samples = [sample(0, 1000, 4096), sample(busy, 2000, 4096)];
      return Array.from({ length: 5 }, (_, index) => ({
        ...base,
        harness: { cpuPercent: harness, pssMib: 0 },
        run: index + 1,
        samples: read
          ? samples
          : samples.map(({ harnessUsec: _, ...older }) => older),
      }));
    };
    const cpuCell = (rows: ReturnType<typeof summarize>) => {
      const text = markdown(rows);
      const table = text.slice(text.indexOf("### CPU, less the harness's own"));
      return table.split("\n").find((line) => line.startsWith("| sway |"));
    };
    // 2.5% of one core apart; the harness 3 apart: called only once it's
    // taken out.
    const taken = summarize([
      ...at("domicile", 10, 4, true),
      ...at("sway", 9.375, 1, true),
    ]);
    const kept = summarize([
      ...at("domicile", 10, 4, false),
      ...at("sway", 9.375, 1, false),
    ]);
    expect(cpuCell(taken)).toContain("≠");
    expect(cpuCell(kept)).not.toContain("≠");
  });

  test("counts a run without its page work as incomplete", () => {
    const { pageWork: _, ...older } = run("sway", "web", 4096);
    const [row] = summarize([older]);
    expect(row?.incomplete).toBe(1);
    expect(row?.pageTaskSpread).toEqual({});
  });

  test("calls Slack dialogs closed in some runs only unpublishable", () => {
    const closing = (desktop: string, labels: string[]) => {
      const base = run(desktop, "chat-and-web", 4096);
      return {
        ...base,
        raw: { ...base.raw, slackSignIn: { dialogsClosed: labels } },
      };
    };
    const same = [closing("sway", ["Upsell"]), closing("gnome", ["Upsell"])];
    const differing = [closing("sway", ["Upsell"]), closing("gnome", [])];
    expect(unpublishable(summarize(same)).join("\n")).not.toContain(
      "dialogs were closed",
    );
    expect(unpublishable(summarize(differing)).join("\n")).toContain(
      "sway chat-and-web: Upsell ×1 of 1; gnome chat-and-web: none",
    );
    const someRuns = [
      { ...closing("sway", ["Upsell"]), run: 1 },
      { ...closing("sway", []), run: 2 },
    ];
    expect(unpublishable(summarize(someRuns)).join("\n")).toContain(
      "sway chat-and-web: Upsell ×1 of 2",
    );
  });

  test("names an unlabeled Slack dialog by its shape", () => {
    const base = run("plasma", "chat-and-web", 4096);
    const shape = {
      classes: ["c-sk-modal"],
      partQa: ["sk_close_modal_button"],
      partRoles: ["dialog"],
      qa: "",
    };
    const rows = summarize([
      {
        ...base,
        raw: {
          ...base.raw,
          slackDialogShapes: [shape],
          slackDialogsBeforeWindow: ["unlabeled"],
        },
      },
      run("sway", "chat-and-web", 4096),
    ]);
    expect(unpublishable(rows).join("\n")).toContain(
      `plasma chat-and-web: unlabeled ×1 of 1 (shapes: ${JSON.stringify(shape)} (runs 1))`,
    );
  });

  test("calls a run with no steal recorded unpublishable", () => {
    expect(
      unpublishable(summarize([run("domicile", "rest", 4096)])).join("\n"),
    ).toContain("(steal) in a run of domicile rest");
  });

  test("calls a GPU night without its job's result unpublishable", () => {
    const rows = summarize([
      {
        ...run("domicile", "rest", 4096),
        otherLoad: {
          steps: {},
          window: {
            alwaysOnCpuSeconds: 5,
            camerasRunning: false,
            changed: [],
            comeAndGoneCpuSeconds: 0,
            gpuEpoch: 1,
            gpuSamples: 300,
            hostBusySeconds: 40,
            nfsdBytes: 0,
            nfsdCalls: 0,
            otherServicesCpuSeconds: 0,
            othersSmPercentSum: 600,
            othersVideoPercentSum: 3000,
            ownCpuSeconds: 10,
            ownUnit: "github-runner-domicile-pr.service",
            seconds: 300,
            services: [],
            units: {},
            userCpuSeconds: 0,
            zfsBusy: [],
          },
        },
      },
    ]);
    expect(unpublishable(rows).join("\n")).toContain(
      "How the job that measured the night on crux ended wasn't given",
    );
  });

  test("calls a run missing a gate's record unpublishable", () => {
    const { content: _, ...bare } = run("domicile", "rest", 4096);
    expect(unpublishable(summarize([bare])).join("\n")).toContain(
      "Some runs lack a record the checks here read",
    );
  });

  test("calls a page held to a lower frame rate unpublishable", () => {
    expect(
      unpublishable(
        summarize([
          {
            ...run("domicile", "chat-and-web", 4096),
            raw: { framesInASecond: { before: { browser: 60, slack: 30 } } },
          },
        ]),
      ).join("\n"),
    ).toContain("domicile chat-and-web: slack before (30)");
  });

  test("calls a page asked for less motion unpublishable", () => {
    expect(
      unpublishable(
        summarize([
          {
            ...run("domicile", "chat-and-web", 4096),
            reducedMotion: { browser: false, slack: true },
          },
        ]),
      ).join("\n"),
    ).toContain("domicile chat-and-web: slack): a page that honors it");
  });

  test("calls other work on crux unpublishable, and tables the rest", () => {
    const load = (cpuSeconds: number, smPercentSum: number) => ({
      alwaysOnCpuSeconds: 5,
      camerasRunning: false,
      changed: [],
      comeAndGoneCpuSeconds: 0,
      gpuSamples: 300,
      hostBusySeconds: 40,
      otherServicesCpuSeconds: 0,
      othersSmPercentSum: 600,
      othersVideoPercentSum: 3000,
      ownCpuSeconds: 10,
      seconds: 300,
      services: [] as { cpuSeconds: number; kind: string }[],
      units: {
        "github-runner-domicile-light.service": { cpuSeconds, smPercentSum },
      },
      userCpuSeconds: 0,
      zfsBusy: [] as string[],
    });
    const quiet = {
      ...run("domicile", "rest", 4096),
      otherLoad: {
        steps: { "launch slack": load(0.1, 0) },
        window: load(1, 0),
      },
    };
    const results = summarize([quiet]);
    expect(unpublishable(results).join("\n")).not.toContain(
      "Something else ran on crux",
    );
    expect(markdown(results)).toContain(
      "| domicile | rest | 10% | 10–10% | 2% | 10% |",
    );
    const busy = unpublishable(
      summarize([
        {
          ...quiet,
          otherLoad: {
            steps: {
              "launch slack": {
                ...load(0, 5),
                changed: ["a ZFS snapshot"],
              },
            },
            window: {
              ...load(30, 0),
              alwaysOnCpuSeconds: 900,
              camerasRunning: true,
              comeAndGoneCpuSeconds: 20,
              otherServicesCpuSeconds: 100,
              pausedRunning: ["immich-server.service", "syncthing.service"],
              services: [{ cpuSeconds: 100, kind: "the Chromium tree's sync" }],
              userCpuSeconds: 60,
              zfsBusy: ["scan: scrub in progress since Sun"],
            },
          },
        },
      ]),
    ).join("\n");
    expect(busy).toContain(
      "run 1, the window: github-runner-domicile-light.service used 30.00 s of CPU in 300.0 s",
    );
    expect(busy).toContain(
      "run 1, launch slack: github-runner-domicile-light.service used the GPU",
    );
    expect(busy).toContain(
      "run 1, the window: sessions on crux used 60.00 s of CPU in 300.0 s",
    );
    expect(busy).toContain(
      "run 1, the window: the Nix daemon, other services and those that came and went together used 120.00 s",
    );
    expect(busy).toContain(
      "run 1, the window: the Chromium tree's sync used 100.00 s",
    );
    expect(busy).toContain(
      "run 1, the window: a pool was busy (scan: scrub in progress since Sun)",
    );
    expect(busy).toContain(
      "run 1, the window: crux's cameras were running (a night stops them)",
    );
    expect(busy).toContain(
      "run 1, the window: immich-server.service, syncthing.service ran on crux (a night stops them)",
    );
    // A service that started or stopped is listed, not held against the
    // night: its use is in the services that came and went.
    expect(busy).not.toContain("started or stopped");
  });

  test("calls a burst of crux's always-on services, or many small services, unpublishable", () => {
    const window = (alwaysOnCpuSeconds: number, services: number[]) => ({
      alwaysOnCpuSeconds,
      camerasRunning: false,
      changed: [],
      comeAndGoneCpuSeconds: 0,
      gpuSamples: 300,
      hostBusySeconds: 40,
      otherServicesCpuSeconds: services.reduce((sum, used) => sum + used, 0),
      othersSmPercentSum: 600,
      othersVideoPercentSum: 3000,
      ownCpuSeconds: 10,
      seconds: 300,
      services: services.map((cpuSeconds) => ({
        cpuSeconds,
        kind: "another service",
      })),
      units: {},
      userCpuSeconds: 0,
      zfsBusy: [],
    });
    const reasons = unpublishable(
      summarize(
        [window(5, []), window(5, []), window(200, [3, 3, 3])].map(
          (load, index) => ({
            ...run("domicile", "rest", 4096),
            otherLoad: { steps: {}, window: load },
            run: index + 1,
          }),
        ),
      ),
    ).join("\n");
    expect(reasons).toContain(
      "run 3, the window: crux's always-on services used 200.00 s of CPU in 300.0 s, against 1.7% of a core over the night",
    );
    expect(reasons).toContain(
      "run 3, the window: the Nix daemon, other services and those that came and went together used 9.00 s of CPU in 300.0 s",
    );
    expect(reasons).not.toContain("run 1, the window");
  });

  test("holds a long timed step to the always-on services' rate over the windows, and a launch to the steps'", () => {
    // The services run at 18% of a core over each window; most steps are
    // short launches that see 13%; the key test is 20 s at 20%, its usual
    // rate, and one run's is a real burst at 60%.
    const load = (alwaysOnCpuSeconds: number, seconds: number) => ({
      alwaysOnCpuSeconds,
      camerasRunning: false,
      changed: [],
      comeAndGoneCpuSeconds: 0,
      gpuSamples: 0,
      hostBusySeconds: 0,
      otherServicesCpuSeconds: 0,
      othersSmPercentSum: 0,
      othersVideoPercentSum: 0,
      ownCpuSeconds: 0,
      seconds,
      services: [],
      units: {},
      userCpuSeconds: 0,
      zfsBusy: [],
    });
    const reasons = unpublishable(
      summarize(
        [4, 4, 12].map((keys, index) => ({
          ...run("sway", "chat-and-web", 4096),
          otherLoad: {
            steps: {
              "launch browser": load(0.26, 2),
              // Run 2's is over the steps' rate, under the windows'.
              "launch slack": load(index === 1 ? 0.8 : 0.39, 3),
              "launch slack again": load(0.26, 2),
              "smoothness and keys": load(keys, 20),
            },
            window: load(54, 300),
          },
          run: index + 1,
        })),
      ),
    ).join("\n");
    expect(reasons).not.toContain("run 1, smoothness and keys");
    expect(reasons).toContain(
      "run 2, launch slack: crux's always-on services used 0.80 s of CPU in 3.0 s, against 13.0% of a core over the night's timed steps",
    );
    expect(reasons).toContain(
      "run 3, smoothness and keys: crux's always-on services used 12.00 s of CPU in 20.0 s",
    );
  });

  test("holds the Nix daemon, other services and those that came and went to one limit together", () => {
    const window = {
      alwaysOnCpuSeconds: 5,
      camerasRunning: false,
      changed: [],
      comeAndGoneCpuSeconds: 3,
      gpuSamples: 300,
      hostBusySeconds: 40,
      otherServicesCpuSeconds: 3,
      othersSmPercentSum: 600,
      othersVideoPercentSum: 3000,
      ownCpuSeconds: 10,
      seconds: 300,
      // Each under the listing's floor, so none is named.
      services: [],
      units: { "nix-daemon.service": { cpuSeconds: 3, smPercentSum: 0 } },
      userCpuSeconds: 0,
      zfsBusy: [],
    };
    const reasons = unpublishable(
      summarize([
        {
          ...run("domicile", "rest", 4096),
          otherLoad: { steps: {}, window },
        },
      ]),
    ).join("\n");
    expect(reasons).toContain(
      "run 1, the window: the Nix daemon, other services and those that came and went together used 9.00 s of CPU in 300.0 s",
    );
    expect(reasons).not.toContain("nix-daemon.service used");
  });

  test("calls a burst on the rest of the card unpublishable", () => {
    const window = (othersSmPercentSum: number) => ({
      alwaysOnCpuSeconds: 5,
      camerasRunning: false,
      changed: [],
      comeAndGoneCpuSeconds: 0,
      gpuSamples: 300,
      hostBusySeconds: 40,
      otherServicesCpuSeconds: 0,
      othersSmPercentSum,
      othersVideoPercentSum: 3000,
      ownCpuSeconds: 10,
      seconds: 300,
      services: [],
      units: {},
      userCpuSeconds: 0,
      zfsBusy: [],
    });
    const reasons = unpublishable(
      summarize(
        [600, 900, 6000].map((sum, index) => ({
          ...run("domicile", "rest", 4096),
          otherLoad: { steps: {}, window: window(sum) },
          run: index + 1,
        })),
      ),
    ).join("\n");
    expect(reasons).toContain(
      "run 3, the window: the rest of the card's shader cores were 20.0% busy over 300 samples, against 3.0% over the night",
    );
    expect(reasons).not.toContain("run 2, the window");
    expect(reasons).not.toContain("video engines");
  });

  test("calls an old or mixed guest kernel unpublishable", () => {
    const on = (kernelRelease: string | undefined, desktop = "sway") => ({
      ...run(desktop, "rest", 4096),
      kernelRelease,
    });
    const reasons = (runs: ReturnType<typeof on>[]) =>
      unpublishable(summarize(runs)).join("\n");
    expect(reasons([on("7.3.7"), on("7.3.7", "domicile")])).not.toContain(
      "kernel",
    );
    expect(reasons([on("6.19.0"), on("6.19.0", "domicile")])).not.toContain(
      "kernel",
    );
    expect(reasons([on("6.18.66"), on("6.18.66", "domicile")])).toContain(
      "The guests ran a kernel (6.18.66)",
    );
    expect(reasons([on("7.3.7"), on("6.19.1", "domicile")])).toContain(
      "The guests ran different kernels (6.19.1, 7.3.7)",
    );
    expect(reasons([on(undefined), on("7.3.7", "domicile")])).toContain(
      "unrecorded",
    );
    expect(reasons([on(undefined), on(undefined, "domicile")])).toContain(
      "The guests ran a kernel (unrecorded)",
    );
    expect(reasons([on("garbage"), on("garbage", "domicile")])).toContain(
      "The guests ran a kernel (garbage)",
    );
  });

  test("calls another desktop's animation callbacks faster than the refresh unpublishable", () => {
    const fast = {
      ...run("sway", "chat-and-web", 4096),
      measures: { frameRate: 81.7 },
      raw: { refreshHz: 75 },
    };
    expect(unpublishable(summarize([fast])).join("\n")).toContain(
      "sway chat-and-web: run 1: 81.7 /s at 75 Hz",
    );
  });

  test("calls Domicile's animation callbacks faster than the refresh unpublishable", () => {
    const fast = {
      ...run("domicile", "rest", 4096),
      measures: { frameRate: 120 },
      raw: { refreshHz: 60 },
    };
    expect(unpublishable(summarize([fast])).join("\n")).toContain(
      "domicile rest: run 1: 120 /s at 60 Hz",
    );
  });

  test("calls a night with no sample of QEMU's share of the card unpublishable", () => {
    const blind = {
      ...run("domicile", "rest", 4096),
      raw: { gpuBusy: { samples: 300, smSamples: 0 } },
    };
    const seen = {
      ...run("sway", "rest", 4096),
      raw: { gpuBusy: { samples: 300, smSamples: 12 } },
    };
    expect(unpublishable(summarize([blind])).join("\n")).toContain(
      "On no GPU run did the driver give QEMU's share",
    );
    expect(unpublishable(summarize([blind, seen])).join("\n")).not.toContain(
      "On no GPU run did the driver give QEMU's share",
    );
  });

  test("calls runs from a branch unpublishable", () => {
    const branch = { ...run("domicile", "rest", 4096), ref: "refs/heads/try" };
    expect(unpublishable(summarize([branch])).join("\n")).toContain(
      "other than main (refs/heads/try)",
    );
  });

  test("calls a session on crux's card unpublishable", () => {
    const window = {
      alwaysOnCpuSeconds: 5,
      camerasRunning: false,
      changed: [],
      comeAndGoneCpuSeconds: 0,
      gpuSamples: 300,
      hostBusySeconds: 40,
      otherServicesCpuSeconds: 0,
      othersSmPercentSum: 600,
      othersVideoPercentSum: 3000,
      ownCpuSeconds: 10,
      seconds: 300,
      services: [],
      sessionsSmPercentSum: 450,
      units: {},
      userCpuSeconds: 0,
      zfsBusy: [],
    };
    expect(
      unpublishable(
        summarize([
          {
            ...run("domicile", "rest", 4096),
            otherLoad: { steps: {}, window },
          },
        ]),
      ).join("\n"),
    ).toContain("run 1, the window: a session on crux used the card");
  });

  test("calls a run counted twice unpublishable", () => {
    expect(
      unpublishable(
        summarize([
          run("domicile", "rest", 4096),
          run("domicile", "rest", 4096),
        ]),
      ).join("\n"),
    ).toContain("Two runs share a number in domicile rest");
  });

  test("calls runs with no Domicile row unpublishable", () => {
    expect(unpublishable(summarize([run("sway", "rest", 4096)]))).toContain(
      "No Domicile runs: every comparison with Domicile's went unchecked.",
    );
  });

  test("tables what each page did over the window", () => {
    const table = markdown(
      summarize([
        {
          ...run("domicile", "chat-and-web", 4096),
          pageWork: {
            slack: { LayoutCount: 12, ScriptDuration: 1.25, TaskDuration: 3.5 },
          },
        },
      ]),
    );
    expect(table).toContain("### What each page did over the window");
    expect(table).toContain("| domicile | chat-and-web | slack | 3.5 | 1.3 |");
  });

  test("calls a desktop asked for with no run unpublishable", () => {
    const rows = summarize([run("sway", "rest", 4096)]);
    expect(
      unpublishable(rows, 1, ["console", "gnome"]).filter((why) =>
        why.startsWith("No run finished"),
      ),
    ).toEqual([
      "No run finished for console rest, gnome rest, gnome web, gnome chat-and-web, gnome chat-web-and-editor: a comparison without them is not the one asked for.",
    ]);
  });

  test("calls different editor extensions unpublishable", () => {
    const rows = summarize([
      { ...run("sway", "rest", 4096), extensions: ["a"] },
      { ...run("gnome", "rest", 4096), extensions: ["a", "b"] },
    ]);
    expect(unpublishable(rows).join("\n")).toContain("different extensions");
  });

  test("calls an app off the card unpublishable", () => {
    const rows = summarize([
      {
        ...run("sway", "chat-and-web", 4096),
        drawnOnCard: { sway: true },
        gpuFeatures: {
          browser: {
            gpu_compositing: "enabled",
            rasterization: "disabled_software",
          },
        },
        hostTicksPerSecond: 100,
      },
    ]);
    expect(unpublishable(rows).join("\n")).toContain(
      "off the card on a GPU run (sway chat-and-web)",
    );
    const table = markdown(rows);
    expect(table).toContain("run 1: browser rasterization disabled_software");
    expect(table).toContain("run 1: no record of what slack drew with");
  });

  test("calls a desktop drawn off the card unpublishable", () => {
    const rows = summarize([
      {
        ...run("sway", "rest", 4096),
        drawnOnCard: { "bin/sway": false },
        hostTicksPerSecond: 100,
      },
      { ...run("gnome", "rest", 4096), hostTicksPerSecond: 100 },
    ]);
    const table = markdown(rows);
    expect(table).toContain("run 1: bin/sway made no 3D context");
    expect(table).toContain("run 1: no record of what drew the desktop");
  });

  test("calls failed runs, mixed attempts and missed keys unpublishable", () => {
    const rows = summarize([
      {
        ...run("sway", "chat-and-web", 4096),
        attempt: 1,
        measures: { keysAnswered: 19 },
      },
      { ...run("gnome", "chat-and-web", 4096), attempt: 2, run: 1 },
      { ...run("gnome", "chat-and-web", 4096), attempt: 2, run: 2 },
    ]);
    const reasons = unpublishable(rows, 2).join("\n");
    expect(reasons).toContain(
      "Runs failed or are extra: sway chat-and-web has 1 of 2",
    );
    expect(reasons).toContain("2 attempts of the workflow");
    // gnome's runs recorded no key test: that counts as missed too.
    expect(reasons).toContain(
      "A page missed key presses (sway chat-and-web, gnome chat-and-web)",
    );
    expect(reasons).toContain("a re-run of the workflow");
  });

  test("calls a night that stopped, or whose GPU readings or runner changed, unpublishable", () => {
    const window = (
      gpuEpoch: number,
      ownUnit: string,
      cpuPolicies = ["amd-pstate-epp/powersave"],
      nfsdBytes = 0,
      nfsdCalls = 0,
    ) => ({
      alwaysOnCpuSeconds: 5,
      camerasRunning: false,
      changed: [],
      comeAndGoneCpuSeconds: 0,
      cpuPolicies,
      gpuEpoch,
      gpuSamples: 300,
      hostBusySeconds: 40,
      nfsdBytes,
      nfsdCalls,
      otherServicesCpuSeconds: 0,
      othersSmPercentSum: 600,
      othersVideoPercentSum: 3000,
      ownCpuSeconds: 10,
      ownUnit,
      seconds: 300,
      services: [],
      units: {},
      userCpuSeconds: 0,
      zfsBusy: [],
    });
    const night = (loads: ReturnType<typeof window>[]) =>
      summarize(
        loads.map((load, index) => ({
          ...run("domicile", "rest", 4096),
          otherLoad: { steps: {}, window: load },
          run: index + 1,
        })),
      );
    const alike = night([
      window(1, "github-runner-domicile-pr.service"),
      window(1, "github-runner-domicile-pr.service"),
    ]);
    expect(unpublishable(alike).join("\n")).not.toContain("epochs");
    expect(unpublishable(alike).join("\n")).not.toContain("runners");
    expect(
      unpublishable(alike, undefined, undefined, ["the view was gone"]).join(
        "\n",
      ),
    ).toContain("The night stopped before its end (the view was gone)");
    const reasons = unpublishable(
      night([
        window(1, "github-runner-domicile-pr.service"),
        window(2, "github-runner-domicile-pr-two.service"),
      ]),
    ).join("\n");
    expect(reasons).toContain("in 2 epochs of crux's readings");
    expect(reasons).toContain("measured by 2 runners");
    const policies = unpublishable(
      night([
        window(1, "github-runner-domicile-pr.service"),
        window(1, "github-runner-domicile-pr.service", [
          "amd-pstate-epp/performance",
        ]),
      ]),
    ).join("\n");
    expect(policies).toContain("speed settings or software changed");
    const served = unpublishable(
      night([
        window(1, "github-runner-domicile-pr.service"),
        window(
          1,
          "github-runner-domicile-pr.service",
          ["amd-pstate-epp/powersave"],
          64 * 2 ** 20,
        ),
      ]),
    ).join("\n");
    expect(served).toContain(
      "run 2, the window: crux's NFS server served 64.0 MiB",
    );
    expect(served).not.toContain("run 1, the window: crux's NFS");
    expect(
      unpublishable(
        night([
          window(
            1,
            "github-runner-domicile-pr.service",
            ["amd-pstate-epp/powersave"],
            0,
            5000,
          ),
        ]),
      ).join("\n"),
    ).toContain("run 1, the window: crux's NFS server answered 5000 calls");
    expect(
      unpublishable(alike, undefined, undefined, [], "cancelled").join("\n"),
    ).toContain('measured the night ended "cancelled"');
    expect(
      unpublishable(alike, undefined, undefined, [], "success").join("\n"),
    ).not.toContain("measured the night ended");
    // Work only in the boot or a settle, outside every timed stretch.
    const booted = unpublishable(
      summarize(
        [0, 100].map((cpuSeconds, index) => ({
          ...run("domicile", "rest", 4096),
          otherLoad: {
            run: {
              ...window(1, "github-runner-domicile-pr.service"),
              seconds: 1800,
              units: {
                "github-runner-domicile.service": {
                  cpuSeconds,
                  smPercentSum: 0,
                },
              },
            },
            steps: {},
            window: window(1, "github-runner-domicile-pr.service"),
          },
          run: index + 1,
        })),
      ),
    ).join("\n");
    expect(booted).toContain(
      "run 2, the whole run: github-runner-domicile.service used 100.00 s",
    );
    expect(booted).not.toContain("run 1, the whole run");
  });

  test("calls desktops set up differently unpublishable", () => {
    const rows = summarize([
      {
        ...run("domicile", "chat-and-web", 4096),
        focus: { after: ["browser"], before: ["browser"] },
        viewports: { browser: [600, 1000, 1] },
      },
      {
        ...run("sway", "chat-and-web", 4096),
        focus: { after: [], before: ["browser"] },
        viewports: { browser: [900, 1000, 1.25] },
      },
    ]);
    const reasons = unpublishable(rows).join("\n");
    expect(reasons).toContain("different apps had the keyboard");
    expect(reasons).toContain("different pixel ratios (1, 1.25)");
    expect(reasons).toContain("sway's browser +50%");
    expect(markdown(rows)).toContain("browser 900x1000 @1.25x");
  });

  test("calls differing hosts, clocks and own-run setups unpublishable", () => {
    const rows = summarize([
      {
        ...run("sway", "rest", 4096),
        clocksource: "kvm-clock",
        cpu: "EPYC",
        outputs: ["1920x1080 @ 60 Hz"],
        workflowRun: 7,
      },
      {
        ...run("sway", "rest", 4096),
        clocksource: "kvm-clock",
        cpu: "EPYC",
        outputs: ["1920x1080 @ 75 Hz"],
        run: 2,
        workflowRun: 7,
      },
      {
        ...run("gnome", "rest", 4096),
        clocksource: "acpi_pm",
        cpu: "Xeon",
        outputs: ["1920x1080 @ 75 Hz"],
        workflowRun: 8,
      },
    ]);
    const reasons = unpublishable(rows).join("\n");
    expect(reasons).toContain("2 workflow runs");
    expect(reasons).toContain("2 different CPUs");
    expect(reasons).toContain("different clock sources");
    expect(reasons).toContain("sway rest: outputs");
    expect(reasons).toContain("different output modes");
  });

  test("tables page areas against Domicile's, signed", () => {
    const table = markdown(
      summarize([
        {
          ...run("domicile", "chat-and-web", 4096),
          viewports: { browser: [600, 1000, 1] },
        },
        {
          ...run("sway", "chat-and-web", 4096),
          viewports: { browser: [630, 1000, 1] },
        },
      ]),
    );
    expect(table).toContain("- sway, chat-and-web, browser: 5%");
    expect(table).toContain(
      "**Domicile's page is smaller than every other desktop's, so less for it to draw, in: chat-and-web browser.**",
    );
  });

  test("calls editors with different helpers unpublishable", () => {
    const rows = summarize([
      {
        ...run("domicile", "chat-web-and-editor", 4096),
        editorProcesses: ["bun extensionHostProcess.js"],
      },
      {
        ...run("sway", "chat-web-and-editor", 4096),
        editorProcesses: [
          "codium[node.mojom.NodeService]",
          "codium tsserver.js",
        ],
      },
    ]);
    expect(unpublishable(rows).join("\n")).toContain(
      "started different helpers on different desktops (none / tsserver.js)",
    );
  });

  test("calls stalls, odd timings, animations and Node services unpublishable", () => {
    const rows = summarize([
      {
        ...run("domicile", "chat-web-and-editor", 4096),
        animations: { slack: 0 },
        editorProcesses: ["bun node-service:extensionHostProcess.js"],
        stalls: ["domicile: frame sink 3 got no begin frames"],
      },
      {
        ...run("sway", "chat-web-and-editor", 4096),
        animations: { slack: 1 },
        editorProcesses: [
          "codium[node.mojom.NodeService]",
          "codium[node.mojom.NodeService]",
        ],
        settings: {
          intervalSeconds: 10,
          settleSeconds: 30,
          windowSeconds: 300,
        },
      },
    ]);
    const reasons = unpublishable(rows).join("\n");
    expect(reasons).toContain("A desktop said a page stalled");
    expect(reasons).toContain("weren't the standard");
    expect(reasons).toContain(
      "sway chat-web-and-editor slack: 1 against Domicile's 0",
    );
    expect(reasons).toContain(
      "different number of Node services on different desktops (1 / 2)",
    );
    expect(markdown(rows)).toContain("### Stalls and restarts");
  });

  test("calls a dark page, or one whose scheme wasn't recorded, unpublishable", () => {
    const light = { browser: false, slack: false };
    const reasons = (dark: Record<string, boolean> | undefined) =>
      unpublishable(
        summarize([
          { ...run("domicile", "chat-and-web", 4096), dark: light },
          {
            ...run("sway", "chat-and-web", 4096),
            ...(dark === undefined ? {} : { dark }),
          },
        ]),
      ).join("\n");
    expect(reasons(light)).not.toContain("drawn dark");
    expect(reasons({ ...light, browser: true })).toContain(
      "sway chat-and-web: browser)",
    );
    expect(reasons(undefined)).toContain("browser (unrecorded)");
  });

  test("calls clock reads that make system calls unpublishable", () => {
    expect(
      unpublishable(
        summarize([{ ...run("domicile", "rest", 4096), clockSyscalls: 1 }]),
      ).join("\n"),
    ).toContain("A guest's clock reads left the vDSO for a system call");
  });

  test("calls a run with Domicile's focus logged at debug unpublishable", () => {
    const reasons = (focusLog: boolean) =>
      unpublishable(
        summarize([{ ...run("domicile", "web", 4096), focusLog }]),
      ).join("\n");
    expect(reasons(true)).toContain("logged Domicile's windows and input");
    expect(reasons(false)).not.toContain("logged Domicile's windows and input");
  });

  test("calls an emulated clock source unpublishable", () => {
    const rows = summarize([
      { ...run("domicile", "rest", 4096), clocksource: "acpi_pm" },
      { ...run("sway", "rest", 4096), clocksource: "acpi_pm" },
    ]);
    expect(unpublishable(rows).join("\n")).toContain("a clock QEMU emulates");
  });

  test("counts a short burst of steal in one interval", () => {
    const burst = {
      ...run("sway", "rest", 4096),
      samples: [
        { ...sample(0, 1000, 4096), stealTicks: 0 },
        { ...sample(100, 2000, 4096), stealTicks: 100 },
        { ...sample(200, 12_000, 4096), stealTicks: 100 },
      ],
    };
    // 100 of 1000 ticks on 4 cores is 40% of a core, though the window
    // averages to 3.6%.
    expect(unpublishable(summarize([burst])).join("\n")).toContain("(steal)");
  });

  test("calls a page that shows something else than on Domicile unpublishable", () => {
    const rows = summarize([
      {
        ...run("domicile", "chat-and-web", 4096),
        content: { slack: ["general - Slack", []] },
      },
      {
        ...run("sway", "chat-and-web", 4096),
        content: { slack: ["Slack needs your permission - Slack", []] },
      },
    ]);
    expect(unpublishable(rows).join("\n")).toContain("sway chat-and-web slack");
  });

  test("counts each editor helper, not each kind once", () => {
    const helpers = (tsservers: number) => ({
      ...run("sway", "chat-web-and-editor", 4096),
      editorProcesses: [
        ...Array.from({ length: tsservers }, () => "codium tsserver.js"),
        "codium typingsInstaller.js",
      ],
    });
    const rows = summarize([
      { ...helpers(2), desktop: "domicile" },
      helpers(1),
    ]);
    expect(unpublishable(rows).join("\n")).toContain(
      "tsserver.js, tsserver.js, typingsInstaller.js",
    );
  });

  test("calls steal before the window unpublishable", () => {
    const rows = summarize([
      {
        ...run("sway", "rest", 4096),
        samples: [
          { ...sample(0, 1000, 4096), stealTicks: 100 },
          { ...sample(250, 2000, 4096), stealTicks: 100 },
        ],
        upTicks: { stealTicks: 0, totalTicks: 0 },
      },
    ]);
    expect(unpublishable(rows).join("\n")).toContain("in a run of sway rest");
  });

  test("calls a service systemd restarted unpublishable, and tables processes that ended or started again", () => {
    const rows = summarize([
      {
        ...run("plasma", "rest", 4096),
        processChanges: {
          ended: ["alice plasmashell"],
          restarted: ["alice plasmashell"],
          services: ["user plasma-plasmashell.service"],
        },
      },
      {
        ...run("sway", "rest", 4096),
        processChanges: {
          ended: ["alice chromium[utility]"],
          restarted: ["alice gjs"],
          services: [],
        },
      },
    ]);
    const reasons = unpublishable(rows).join("\n");
    expect(reasons).toContain(
      "systemd restarted a service over the window (plasma rest: run 1: user plasma-plasmashell.service)",
    );
    expect(reasons).not.toContain("sway rest: run 1");
    expect(reasons).not.toContain("alice gjs");
    const table = markdown(rows);
    expect(table).toContain("### Lasting processes that ended over the window");
    expect(table).toContain("- sway, rest, run 1: alice chromium[utility]");
    expect(table).toContain(
      "### Lasting processes that started again over the window",
    );
    expect(table).toContain("- sway, rest, run 1: alice gjs");
  });

  test("calls pages beyond the workload's after the window unpublishable", () => {
    const reasons = unpublishable(
      summarize([
        {
          ...run("domicile", "web", 4096),
          targetsAfter: ["DevTools 9222: extra page domicile://shell"],
        },
      ]),
    ).join("\n");
    expect(reasons).toContain(
      "A browser held other pages than the workload's after the window (domicile web: run 1: DevTools 9222: extra page domicile://shell)",
    );
  });

  test("calls a browser that doesn't watch the managed policy unpublishable", () => {
    const reasons = (watched: boolean) =>
      unpublishable(
        summarize([
          {
            ...run("domicile", "web", 4096),
            policyWatched: { "DevTools 9222": watched },
          },
        ]),
      ).join("\n");
    expect(reasons(false)).toContain(
      "A browser didn't watch the managed policy's directory (domicile web: run 1: DevTools 9222)",
    );
    expect(reasons(true)).not.toContain("managed policy");
  });

  test("counts a run without its process changes or policy record as incomplete", () => {
    const { processChanges: _changes, ...unchanged } = run(
      "sway",
      "rest",
      4096,
    );
    const { policyWatched: _watched, ...unwatched } = run("sway", "rest", 4096);
    const { targetsAfter: _targets, ...untargeted } = run("sway", "rest", 4096);
    expect(summarize([unchanged])[0]?.incomplete).toBe(1);
    expect(summarize([untargeted])[0]?.incomplete).toBe(1);
    expect(summarize([unwatched])[0]?.incomplete).toBe(1);
  });

  test("lists a desktop that never went quiet before its settle", () => {
    const table = markdown(
      summarize([
        {
          ...run("gnome", "rest", 4096),
          raw: {
            ...run("gnome", "rest", 4096).raw,
            desktopQuiet: { cores: 0.8, quiet: false, seconds: 305 },
          },
        },
        {
          ...run("sway", "rest", 4096),
          raw: {
            ...run("sway", "rest", 4096).raw,
            desktopQuiet: { cores: 0.1, quiet: true, seconds: 10 },
          },
        },
      ]),
    );
    expect(table).toContain(
      "### Desktops that never went quiet before the settle",
    );
    expect(table).toContain("- gnome, rest, run 1: 0.80 cores after 305 s");
    expect(table).not.toContain("- sway, rest");
  });

  test("tables what the apps already open did while another launched", () => {
    const table = markdown(
      summarize([
        {
          ...run("sway", "chat-and-web", 4096),
          raw: {
            ...run("sway", "chat-and-web", 4096).raw,
            launchNeighbors: {
              "launch browser": {
                slack: { framesAfter: 60, shown: ["visible"] },
              },
            },
          },
        },
        {
          ...run("gnome", "chat-and-web", 4096),
          raw: {
            ...run("gnome", "chat-and-web", 4096).raw,
            launchNeighbors: {
              "launch browser": {
                slack: { framesAfter: 0, shown: ["visible", "hidden"] },
              },
            },
          },
        },
      ]),
    );
    expect(table).toContain("### Apps already open while another launched");
    expect(table).toContain(
      "| sway | chat-and-web | launch browser | slack | visible | 60–60 |",
    );
    expect(table).toContain(
      "| gnome | chat-and-web | launch browser | slack | visible, then hidden | 0–0 |",
    );
  });

  test("calls a stretch with crux's backup pool imported or the host throttled unpublishable, and tables its heat and I/O", () => {
    const heat = (
      reasons: string,
      throttles: number,
      celsius: string,
      mhz: string,
      packageC: number,
    ) => ({
      cpuPackageC: [packageC],
      cpuThrottleCount: throttles,
      gpus: [
        {
          clockEventReasons: reasons,
          gpuTempC: celsius,
          pstate: "P0",
          smClockMhz: mhz,
        },
      ],
    });
    const window = (
      backupImported: boolean,
      reasons: string,
      throttles: number,
    ) => ({
      alwaysOnCpuSeconds: 5,
      backupImported,
      camerasRunning: false,
      changed: [],
      comeAndGoneCpuSeconds: 0,
      gpuSamples: 300,
      hostBusySeconds: 40,
      io: {
        arcHits: 1000,
        arcMisses: 100,
        netCardBytes: 3 * 2 ** 20,
        pools: {
          tank: { ios: 10, readSectors: 2048, writtenSectors: 4096 },
        },
        wireguardBytes: 2 ** 19,
      },
      otherServicesCpuSeconds: 0,
      othersSmPercentSum: 600,
      othersVideoPercentSum: 3000,
      ownCpuSeconds: 10,
      seconds: 300,
      services: [],
      thermal: {
        end: heat(reasons, throttles, "45", "1600", 60),
        start: heat("0x0000000000000001", 0, "41", "1500", 50),
      },
      units: {},
      userCpuSeconds: 0,
      zfsBusy: [],
    });
    const night = (load: ReturnType<typeof window>) =>
      summarize([
        {
          ...run("domicile", "rest", 4096),
          otherLoad: { steps: {}, window: load },
        },
      ]);
    const quiet = night(window(false, "0x0000000000000001", 0));
    expect(unpublishable(quiet).join("\n")).not.toContain(
      "Something else ran on crux",
    );
    const table = markdown(quiet);
    expect(table).toContain("### Heat and clocks on crux");
    expect(table).toContain(
      "| domicile | rest | 41–45 °C | 1500–1600 MHz | P0 | 50–60 °C |",
    );
    expect(table).toContain("### crux's disks and network");
    expect(table).toContain(
      "| domicile | rest | 1.0 MiB | 2.0 MiB | 3.0 MiB | 0.5 MiB | 1000 | 100 |",
    );
    const busy = unpublishable(
      night(window(true, "0x0000000000000040", 3)),
    ).join("\n");
    expect(busy).toContain(
      "run 1, the window: crux's backup pool (tank-backup) was imported (its hand-run backup copies to it)",
    );
    expect(busy).toContain(
      "run 1, the window: the card held its clocks for heat or power (0x0000000000000040)",
    );
    expect(busy).not.toContain("throttled");
    expect(markdown(night(window(false, "0x0000000000000004", 3)))).toContain(
      "- domicile, rest, run 1: the window: 3 throttle events",
    );
    // The software power cap alone is no refusal.
    expect(
      unpublishable(night(window(false, "0x0000000000000004", 0))).join("\n"),
    ).not.toContain("held its clocks");
  });
});

describe("audit gates", () => {
  // One stretch's reading of the rest of crux: `rest` s of CPU outside the
  // runner over `seconds`.
  const stretch = (
    rest: number,
    seconds = 300,
    extra: Record<string, unknown> = {},
  ) => ({
    alwaysOnCpuSeconds: 0,
    camerasRunning: false,
    changed: [],
    comeAndGoneCpuSeconds: 0,
    gpuSamples: 0,
    hostBusySeconds: 10 + rest,
    otherServicesCpuSeconds: 0,
    othersSmPercentSum: 0,
    othersVideoPercentSum: 0,
    ownCpuSeconds: 10,
    seconds,
    services: [] as { cpuSeconds: number; kind: string }[],
    units: {},
    userCpuSeconds: 0,
    zfsBusy: [] as string[],
    ...extra,
  });
  const night = (
    loads: ReturnType<typeof stretch>[],
    steps: Record<string, ReturnType<typeof stretch>>[] = [],
  ) =>
    summarize(
      loads.map((window, index) => ({
        ...run("domicile", "rest", 4096),
        otherLoad: { steps: steps[index] ?? {}, window },
        run: index + 1,
      })),
    );

  test("holds the rest of crux's CPU to its night's median plus an allowance", () => {
    // 17% of a core is the night's usual; run 3 ran beside a backup's
    // kernel threads at 90%.
    const reasons = unpublishable(
      night(
        [stretch(51), stretch(51), stretch(270)],
        [
          { "launch slack": stretch(0.5, 3) },
          { "launch slack": stretch(0.5, 3) },
          { "launch slack": stretch(3, 3) },
        ],
      ),
    ).join("\n");
    expect(reasons).toContain(
      "run 3, the window: the rest of crux (its kernel threads, the GPU sampler and every service outside this runner) used 270.00 s of CPU in 300.0 s, against 17.0% of a core over the night's windows",
    );
    expect(reasons).not.toContain("launch slack: the rest of crux");
    expect(reasons).not.toContain("run 1, the window: the rest of crux");
  });

  test("names where a burst's CPU outside every service went", () => {
    const kernel = {
      ksmFullScans: 0,
      modesSeconds: { iowait: 1, irq: 2, softirq: 30, system: 150 },
      softirqs: { BLOCK: 5000, NET_RX: 90_000, SCHED: 20_000, TIMER: 70_000 },
      threadsCpuSeconds: 180.25,
      vmstat: { compact_stall: 0, pgscan_kswapd: 1200 },
    };
    const reasons = unpublishable(
      night([stretch(51), stretch(51), stretch(270, 300, { kernel })]),
    ).join("\n");
    expect(reasons).toContain(
      "(root-only CPU, kernel threads and interrupts, about 180.3 s; system 150.0 s, irq 2.0 s, softirq 30.0 s, iowait 1.0 s; softirqs NET_RX 90000, TIMER 70000, SCHED 20000; pgscan_kswapd 1200)",
    );
  });

  test("names a burst's cgroups and split over the window's intervals", () => {
    const kernel = {
      ksmFullScans: 0,
      modesSeconds: { iowait: 1, irq: 2, softirq: 3, system: 60 },
      softirqs: {},
      threadsCpuSeconds: 200,
      vmstat: {},
    };
    const interval = (user: number, cameAndWent: string[] = []) => ({
      cameAndWent,
      guestSeconds: 0,
      rootOnly: { system: 1, usage: user + 1, user },
      rootProcs: 3,
      seconds: 10,
      top: { "system.slice": 2 },
    });
    const cruxIntervals = [
      interval(0),
      interval(8, ["burst.scope"]),
      interval(5),
    ];
    const reasons = unpublishable(
      night([
        stretch(51),
        stretch(51),
        stretch(270, 300, { cruxIntervals, kernel }),
      ]),
    ).join("\n");
    expect(reasons).toContain(
      "; by 10 s: root's own user 13.0 s, kernel 3.0 s, guest 0.0 s; 2 of 3 intervals over 0.2 of a core, the busiest 0.90 at 10 s, root processes 3; top-level cgroups that came and went: burst.scope)",
    );
  });

  test("puts the ticks' busy time beside the scheduler's exact run time", () => {
    const kernel = {
      ksmFullScans: 0,
      modesSeconds: { iowait: 1, irq: 2, softirq: 3, system: 60 },
      softirqs: {},
      threadsCpuSeconds: 200,
      vmstat: {},
    };
    const interval = {
      busyTickSeconds: 9,
      cameAndWent: [],
      guestSeconds: 0,
      rootOnly: { system: 1, usage: 7, user: 6 },
      rootOnlyRunSeconds: 0.5,
      rootProcs: 0,
      runSeconds: 140,
      seconds: 10,
      top: { "system.slice": 2 },
    };
    const reasons = unpublishable(
      night([
        stretch(51),
        stretch(51),
        stretch(270, 300, { cruxIntervals: [interval, interval], kernel }),
      ]),
    ).join("\n");
    expect(reasons).toContain(
      "; by the scheduler's clock: busy 280.0 s against 18.0 s by the tick, root's own 1.0 s)",
    );
  });

  describe("the rest of crux by the scheduler's clock", () => {
    const kernel = {
      ksmFullScans: 0,
      modesSeconds: { iowait: 1, irq: 2, softirq: 1, system: 60 },
      softirqs: {},
      threadsCpuSeconds: 200,
      vmstat: {},
    };
    // 30 intervals of 10 s: `run` s of run time and `wait` s of the VM's
    // wait for a CPU over the window.
    const intervals = (run: number, wait = 3, count = 30) =>
      Array.from({ length: count }, () => ({
        busyTickSeconds: 9,
        cameAndWent: [],
        cpusChanged: false,
        guestSeconds: 0,
        ownWaitSeconds: wait / count,
        rootOnly: { system: 1, usage: 6, user: 5 },
        rootOnlyRunSeconds: 0.6,
        rootProcs: 0,
        runSeconds: run / count,
        seconds: 300 / count,
        top: { "system.slice": 3 },
        waitSeconds: 1,
      }));
    // Ticks 17% of a core; run time 70 s, so exact 21%.
    const at = (
      ticks: number,
      list: Record<string, unknown>[] = intervals(70),
    ) => stretch(ticks, 300, { cruxIntervals: list, kernel });
    const reasons = (loads: ReturnType<typeof stretch>[]) =>
      unpublishable(night(loads)).join("\n");

    test("passes a burst only the ticks see, the VM's wait as usual", () => {
      // Ticks say 270 s busy, as on the 12-30 runs; run time doesn't move.
      expect(reasons([at(51), at(51), at(270)])).not.toContain(
        "the rest of crux",
      );
    });

    test("refuses a burst only the ticks see where the VM waited longer", () => {
      const text = reasons([at(51), at(51), at(270, intervals(70, 30))]);
      expect(text).toContain("this runner's tasks waited 30.00 s for a CPU");
      expect(text).toContain("against 3.00 s usual for domicile rest");
    });

    test("holds each desktop's wait to its own usual", () => {
      const on = (
        desktop: string,
        load: ReturnType<typeof stretch>,
        n: number,
      ) => ({
        ...run(desktop, "rest", 4096),
        otherLoad: { steps: {}, window: load },
        run: n,
      });
      const text = unpublishable(
        summarize([
          // GNOME's threads wait 30 s a window by themselves; Domicile's 1.
          on("gnome", at(51, intervals(70, 30)), 1),
          on("gnome", at(270, intervals(70, 30)), 2),
          on("domicile", at(51, intervals(70, 1)), 1),
          on("domicile", at(51, intervals(70, 1)), 2),
          on("domicile", at(270, intervals(70, 15)), 3),
        ]),
      ).join("\n");
      expect(text).toContain(
        "domicile rest: run 3, the window: crux's ticks read",
      );
      expect(text).not.toContain("gnome rest: run 2");
    });

    test("holds no wait against a window whose ticks read below its run time", () => {
      // Past the tick gate (17% usual) but under run time: no burst the
      // ticks alone saw, whatever the wait.
      const under = reasons([at(51), at(51), at(85, intervals(95, 30))]);
      expect(under).not.toContain("the rest of crux");
      expect(under).not.toContain("crux's ticks read");
      // A little above run time, the wait is held again.
      expect(reasons([at(51), at(51), at(95, intervals(95, 30))])).toContain(
        "crux's ticks read",
      );
    });

    test("refuses a tick burst mostly outside user mode", () => {
      const kernelBurst = intervals(70).map((i) => ({
        ...i,
        rootOnly: { system: 6, usage: 6, user: 0 },
      }));
      expect(reasons([at(51), at(51), at(270, kernelBurst)])).toContain(
        "of it in user mode outside every service: kernel work run time may show late",
      );
    });

    test("caps the night's usual by exact run time at 40%", () => {
      const busy = () => at(270, intervals(330));
      expect(reasons([busy(), busy(), busy()])).toContain(
        "against a ceiling of 40.0% of a core",
      );
    });

    test("refuses real work, which shows in the run time too", () => {
      expect(reasons([at(51), at(51), at(270, intervals(330))])).toContain(
        "of CPU by the scheduler's clock in 300.0 s",
      );
    });

    test("holds the whole night by the tick unless every window can be read exactly", () => {
      const tick = "used 270.00 s of CPU in 300.0 s";
      const unread = intervals(70).map((i, index) =>
        index === 0 ? { ...i, runSeconds: undefined } : i,
      );
      expect(reasons([at(51, unread), at(51), at(270)])).toContain(tick);
      // An interval missing: run time short of the window.
      expect(
        reasons([at(51), at(51), at(270, intervals(70, 3, 29).slice(1))]),
      ).toContain(tick);
      const offline = intervals(70).map((i, index) =>
        index === 0 ? { ...i, cpusChanged: true } : i,
      );
      expect(reasons([at(51), at(51), at(270, offline)])).toContain(tick);
      const late = intervals(70).map((i, index) =>
        index === 0 ? { ...i, rootOnlyRunSeconds: -3 } : i,
      );
      expect(reasons([at(51), at(51), at(270, late)])).toContain(tick);
    });
  });

  test("lists pages loaded again for another version", () => {
    const table = markdown(
      summarize([
        {
          ...run("gnome", "web", 4096),
          variantReloads: ["https://github.com/cprussin/domicile/tree/x"],
        },
      ]),
    );
    expect(table).toContain("### Loaded again for another version");
    expect(table).toContain(
      "- gnome, web, run 1: https://github.com/cprussin/domicile/tree/x",
    );
  });

  test("leaves out a launch timed on a page's other version", () => {
    const [row] = summarize(
      [2, 9, 3].map((seconds, index) => ({
        ...run("gnome", "web", 4096),
        measures: {
          browserFirstPaintSeconds: 1,
          browserLaunchSeconds: seconds,
        },
        run: index + 1,
        ...(index === 1
          ? { variantReloads: ["https://github.com/cprussin/domicile/tree/x"] }
          : {}),
      })),
    );
    expect(row?.measures.browserLaunchSeconds).toMatchObject({
      max: 3,
      min: 2,
      runs: 2,
    });
    expect(row?.measures.browserFirstPaintSeconds?.runs).toBe(3);
  });

  test("holds only the windows: launches and whole runs carry the desktop's own disk work", () => {
    // The 12-26 night's shape: windows ~18%, launches 50–90%, whole runs
    // 40–75% by desktop.
    const launches = [0.5, 0.9, 0.85];
    const nights = [0.17, 0.18, 0.19].map((window, index) => ({
      ...run("plasma", "rest", 4096),
      otherLoad: {
        run: stretch(0.75 * 500, 500),
        steps: { "launch browser": stretch((launches[index] ?? 0) * 3, 3) },
        window: stretch(window * 300),
      },
      run: index + 1,
    }));
    expect(unpublishable(summarize(nights)).join("\n")).not.toContain(
      "the rest of crux",
    );
  });

  test("says the rest of crux is measured and held, not the same by design", () => {
    const table = markdown(night([stretch(51)]));
    expect(table).not.toContain("the same for every desktop by design");
    expect(table).toContain(
      "Its CPU (by /proc/stat's ticks) is held to 10% of a core plus 1 s past its median",
    );
  });

  test("caps each night's usual load of the rest of crux", () => {
    // Busy all night: the medians themselves are the burst.
    const cpu = unpublishable(
      night([stretch(270), stretch(270), stretch(270)]),
    ).join("\n");
    expect(cpu).toContain(
      "run 1, the window: the rest of crux (its kernel threads, the GPU sampler and every service outside this runner) used 270.00 s of CPU in 300.0 s, against a ceiling of 30.0% of a core (its median over the night's windows was 90.0%)",
    );
    const alwaysOn = unpublishable(
      night(
        [1, 2, 3].map(() =>
          stretch(340, 300, { alwaysOnCpuSeconds: 330, hostBusySeconds: 350 }),
        ),
      ),
    ).join("\n");
    expect(alwaysOn).toContain(
      "crux's always-on services used 330.00 s of CPU in 300.0 s, against a ceiling of 25.0% of a core (its median over the night's windows was 110.0%)",
    );
    const card = unpublishable(
      night(
        [1, 2, 3].map(() =>
          stretch(51, 300, { gpuSamples: 300, othersVideoPercentSum: 15_000 }),
        ),
      ),
    ).join("\n");
    expect(card).toContain(
      "the rest of the card's video engines were 50.0% busy over 300 samples, against a ceiling of 5.0% (its median over the night was 50.0%)",
    );
  });

  // Five runs a desktop, its memory in KiB per run.
  const five = (desktop: string, kibs: readonly number[]) =>
    kibs.map((kib, index) => ({
      ...run(desktop, "rest", kib),
      run: index + 1,
    }));

  test("counts differing cells by table, Domicile ahead and behind, and claims no pattern from one night", () => {
    const table = markdown(
      summarize([
        ...five("domicile", [4096, 5120, 6144, 5120, 5120]),
        ...five("gnome", [12_288, 13_312, 12_288, 12_288, 12_288]),
        ...five("sway", [1024, 1024, 1024, 1024, 1024]).map((r) => ({
          ...r,
          samples: r.samples.map((one) => ({ ...one, usedKib: 1024 })),
        })),
      ]),
    );
    expect(table).toContain(
      "- Memory in use (whole VM): Domicile ahead in 1, behind in 1, of 2.",
    );
    expect(table).not.toContain("cells compared with Domicile's differ");
    expect(table).not.toContain("a pattern across workloads");
    expect(table).toContain("a pattern across nights");
    // The main count's cells lean too, by their tables' notes.
    expect(table).toContain(
      "The cells counted in those tables lean toward Domicile too, by what each table's note lists",
    );
  });

  test("calls an unknown or uneven run count unpublishable", () => {
    const even = summarize([run("domicile", "rest", 4096)]);
    expect(unpublishable(even).join("\n")).toContain(
      "How many runs each group was asked for wasn't given",
    );
    expect(unpublishable(even, 1).join("\n")).not.toContain("wasn't given, so");
    const uneven = summarize([
      run("domicile", "rest", 4096),
      run("sway", "rest", 4096),
      { ...run("sway", "rest", 4096), run: 2 },
    ]);
    expect(unpublishable(uneven).join("\n")).toContain(
      "The groups stand on different run counts (domicile rest 1, sway rest 2)",
    );
  });

  test("calls any Domicile engine build but the official one unpublishable", () => {
    const built = (engineBuild: string | null) =>
      unpublishable(
        summarize([{ ...run("domicile", "rest", 4096), engineBuild }]),
      ).join("\n");
    expect(built("official")).not.toContain("engine build");
    expect(built("checked")).toContain(
      "Domicile didn't run the official engine build in every run (domicile rest: checked)",
    );
    expect(built(null)).toContain("(domicile rest: unrecorded)");
    expect(built("debug")).toContain("(domicile rest: debug)");
  });

  test("calls anything in the harness's cgroup but the harness unpublishable", () => {
    const listed = (harnessProcesses: string[]) =>
      unpublishable(
        summarize([{ ...run("domicile", "rest", 4096), harnessProcesses }]),
      ).join("\n");
    expect(
      listed(["base64", "bash", "python3.14", "runuser", "sh", "timeout"]),
    ).not.toContain("harness's cgroup");
    expect(listed(["bash", "stress-ng"])).toContain(
      "The harness's cgroup held programs the harness doesn't run (domicile rest: stress-ng)",
    );
  });

  test("names what each memory table measured", () => {
    const table = markdown(summarize([run("domicile", "rest", 4096)]));
    expect(table).toContain(
      "MemTotal less MemAvailable, read every 10 seconds over the window: each run's median sample.",
    );
    expect(table).toContain(
      "The PSS of every process whose real user is the session's (alice), summed, read every 10 seconds over the window: each run's median sample.",
    );
  });

  test("calls runs with no commit, or more than one, unpublishable, and names commit and engine", () => {
    const rows = summarize([
      {
        ...run("domicile", "rest", 4096),
        binaries: ["domicile-0.0.0", "domicile-engine-df77e5d"],
      },
      run("sway", "rest", 4096),
    ]);
    expect(provenance(rows)).toBe(
      "Commit e23a71c9. Domicile's engine: domicile-engine-df77e5d, official build.",
    );
    expect(unpublishable(rows).join("\n")).not.toContain("commit");
    const mixed = summarize([
      run("domicile", "rest", 4096),
      { ...run("sway", "rest", 4096), commit: "0badc0de" },
      { ...run("gnome", "rest", 4096), commit: undefined },
    ]);
    expect(provenance(mixed)).toBe(
      "Commits 0badc0de, e23a71c9, unrecorded. Domicile's engine: unrecorded, official build.",
    );
    expect(unpublishable(mixed).join("\n")).toContain(
      "The runs' code didn't come from one recorded commit (0badc0de, e23a71c9, unrecorded)",
    );
  });

  test("calls a measure some desktops took and others didn't unpublishable", () => {
    const reasons = unpublishable(
      summarize([
        { ...run("domicile", "rest", 4096), measures: { storeMib: 900 } },
        { ...run("sway", "rest", 4096), measures: { storeMib: 800 } },
        run("gnome", "rest", 4096),
      ]),
    ).join("\n");
    expect(reasons).toContain(
      "A measure some desktops took is missing from others in the same workload (gnome rest: storeMib)",
    );
  });

  test("says a cell is the median over the runs, not always one run", () => {
    expect(markdown(summarize([run("domicile", "rest", 4096)]))).toContain(
      "Each cell is the median over the runs (of an even count, the mean of the middle two), then the lowest and highest run.",
    );
  });

  test("says memory growth isn't offset by the harness", () => {
    expect(markdown(summarize([run("domicile", "rest", 4096)]))).toContain(
      "Memory growth isn't offset by it",
    );
  });

  test("rounds each run's GPU memory to whole MiB", () => {
    const base = run("sway", "rest", 4096);
    const [row] = summarize([
      {
        ...base,
        hostTicksPerSecond: 100,
        samples: base.samples.map((one, at) => ({
          ...one,
          host: {
            gpuMib: at === 0 ? 100 : 301,
            gpuPercent: 0,
            qemuTicks: at,
            seconds: at,
          },
        })),
      },
    ]);
    expect(row?.host?.gpuMib.median).toBe(201);
  });

  test("calls a shared app at different versions unpublishable", () => {
    const reasons = (sway: string[]) =>
      unpublishable(
        summarize([
          {
            ...run("domicile", "rest", 4096),
            binaries: ["domicile-engine-df77e5d", "slack-4.53.292"],
          },
          { ...run("sway", "rest", 4096), binaries: sway },
        ]),
      ).join("\n");
    expect(reasons(["slack-4.53.292", "sway-unwrapped-1.12"])).not.toContain(
      "versions",
    );
    // One version under two names (a suffixed output) is one version.
    expect(
      reasons(["slack-4.53.292-fhs", "sway-unwrapped-1.12"]),
    ).not.toContain("versions");
    expect(reasons(["slack-4.54.0", "sway-unwrapped-1.12"])).toContain(
      "A program ran at different versions (slack: 4.53.292, 4.54.0)",
    );
  });
});
