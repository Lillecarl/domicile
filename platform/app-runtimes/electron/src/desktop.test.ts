import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";

import type { MessageBus } from "dbus-next";
import { sessionBus } from "dbus-next";
import {
  chooseFile,
  chooseFileCommand,
  connectDesktop,
  messageBoxCommand,
  messageBoxInput,
  ranSync,
  runCommandSync,
} from "./desktop.ts";
import { startFakeDesktopBus } from "./desktop-bus.fixture.ts";
import { answerAsDefault, startFakeEngine } from "./engine.fixture.ts";

describe("the file chooser", () => {
  let desktopBus: Awaited<ReturnType<typeof startFakeDesktopBus>>;
  let bus: MessageBus;
  beforeAll(async () => {
    desktopBus = await startFakeDesktopBus({ colorScheme: 0, contrast: 0 });
    bus = sessionBus({ busAddress: desktopBus.address });
  });
  afterAll(async () => {
    bus.disconnect();
    await desktopBus.close();
  });

  it("asks the portal and answers with its response", async () => {
    desktopBus.chooser.answer = { response: 0, uris: ["file:///tmp/a.png"] };

    expect(
      await chooseFile(bus, "OpenFile", "Attach", {
        current_folder: ["ay", [...Buffer.from("/tmp\0")]],
        multiple: ["b", true],
      }),
    ).toEqual({ response: 0, uris: ["file:///tmp/a.png"] });
    const asked = desktopBus.chooser.asked.at(-1);
    expect(asked?.method).toBe("OpenFile");
    expect(asked?.title).toBe("Attach");
    expect(asked?.options.multiple).toBe(true);
    expect(Buffer.from(asked?.options.current_folder as Buffer)).toEqual(
      Buffer.from("/tmp\0"),
    );
  });

  it("answers a cancel with no URIs", async () => {
    desktopBus.chooser.answer = { response: 1, uris: [] };

    expect(await chooseFile(bus, "SaveFile", "Save", {})).toEqual({
      response: 1,
      uris: [],
    });
  });

  // chooseFileSync runs this command and blocks on it; this test can't block,
  // since it serves the portal itself, so it runs the command the same way
  // without blocking.
  it("has a command that asks once and prints the answer", async () => {
    desktopBus.chooser.answer = { response: 0, uris: ["file:///tmp/b.txt"] };

    const child = Bun.spawn(
      chooseFileCommand(desktopBus.address, "SaveFile", "Save", {
        current_name: ["s", "b.txt"],
      }),
      {
        stderr: "inherit",
        stdout: "pipe",
      },
    );

    expect(JSON.parse(await new Response(child.stdout).text())).toEqual({
      response: 0,
      uris: ["file:///tmp/b.txt"],
    });
    expect(await child.exited).toBe(0);
    expect(desktopBus.chooser.asked.at(-1)?.options.current_name).toBe("b.txt");
  });
});

describe(connectDesktop, () => {
  it("hears and reaches the desktop's services after the bus restarts", async () => {
    const look = { colorScheme: 1, contrast: 0 };
    const first = await startFakeDesktopBus(look);
    const { address } = first;
    const desktop = await connectDesktop(address);
    const closed: unknown[] = [];
    desktop.notifications.on("NotificationClosed", (id) => closed.push(id));
    await first.close();

    const second = await startFakeDesktopBus(look, { address });
    // Sent while the host may still be joining the bus: it waits for it.
    const sent = await desktop.notifications.notify({
      actions: [],
      appName: "Slack",
      body: "",
      hints: {},
      icon: "",
      replaces: 0,
      summary: "Hello",
      timeout: -1,
    });
    second.closeNotification(sent);
    while (closed.length === 0) {
      await Bun.sleep(5);
    }

    expect(second.notifications).toHaveLength(1);
    expect(closed).toEqual([sent]);
    expect(
      await desktop.settings.ReadOne(
        "org.freedesktop.appearance",
        "color-scheme",
      ),
    ).toMatchObject({ value: 1 });
    second.chooser.answer = { response: 0, uris: ["file:///tmp/a.png"] };
    expect(await desktop.choose("OpenFile", "Attach", {})).toEqual({
      response: 0,
      uris: ["file:///tmp/a.png"],
    });
    await second.close();
  });

  it("answers a call made before the services are back on the bus", async () => {
    const look = { colorScheme: 1, contrast: 0 };
    const first = await startFakeDesktopBus(look);
    const { address } = first;
    const desktop = await connectDesktop(address);
    await first.close();

    const second = await startFakeDesktopBus(look, { address, away: true });
    const scheme = desktop.settings.ReadOne(
      "org.freedesktop.appearance",
      "color-scheme",
    );
    await second.left();
    second.arrive();

    expect(await scheme).toMatchObject({ value: 1 });
    await second.close();
  });
});

describe(messageBoxCommand, () => {
  const request = {
    app: "Notes",
    hello: {
      app_id: "notes",
      electron_version: "45.2.1",
      partition: "persist:electron-notes",
      resources_path: "/x/resources",
    },
    options: {
      buttons: ["Save", "Don't Save"],
      icon: { toPNG: () => undefined },
      message: "Save your changes?",
    },
  };

  const asking = (socket: string, host = process.pid) => ({
    stdin: Buffer.from(messageBoxInput({ ...request, host, socket })),
  });

  it("asks the engine in a window of its own and prints the answer", async () => {
    const engine = await startFakeEngine((sent) =>
      sent.type === "show_message_box"
        ? [
            {
              box: 1,
              checkbox_checked: false,
              response: 1,
              type: "message_box_answered",
              window: 1,
            },
          ]
        : answerAsDefault(sent),
    );
    const child = Bun.spawn(messageBoxCommand(), {
      ...asking(engine.path),
      stderr: "inherit",
      stdout: "pipe",
    });

    expect(JSON.parse(await new Response(child.stdout).text())).toEqual({
      checkboxChecked: false,
      response: 1,
    });
    expect(await child.exited).toBe(0);
    expect(engine.heard).toMatchObject([
      { ...request.hello, type: "hello" },
      { title: "Notes", type: "open_window", window: 1 },
      {
        buttons: ["Save", "Don't Save"],
        message: "Save your changes?",
        type: "show_message_box",
        window: 1,
      },
      { type: "destroy_window", window: 1 },
    ]);
    await engine.close();
  });

  it("fails, saying why, when the engine refuses the box", async () => {
    const engine = await startFakeEngine((sent) =>
      sent.type === "show_message_box"
        ? [{ type: "refused", why: "no such window" }]
        : answerAsDefault(sent),
    );
    const child = Bun.spawn(messageBoxCommand(), {
      ...asking(engine.path),
      stderr: "pipe",
      stdout: "ignore",
    });

    expect(await new Response(child.stderr).text()).toContain(
      "the engine refused the message box: no such window",
    );
    expect(await child.exited).toBe(1);
    await engine.close();
  });

  it("fails, saying why, when the engine refuses the box's window", async () => {
    const engine = await startFakeEngine((sent) =>
      sent.type === "open_window"
        ? [{ type: "window_refused", why: "no shell", window: 1 }]
        : answerAsDefault(sent),
    );
    const child = Bun.spawn(messageBoxCommand(), {
      ...asking(engine.path),
      stderr: "pipe",
      stdout: "ignore",
    });

    expect(await new Response(child.stderr).text()).toContain(
      "the engine refused the message box: no shell",
    );
    expect(await child.exited).toBe(1);
    await engine.close();
  });

  it("asks nothing for a host that's gone", async () => {
    const engine = await startFakeEngine();
    const child = Bun.spawn(messageBoxCommand(), {
      ...asking(engine.path, 1),
      stderr: "inherit",
      stdout: "ignore",
    });

    expect(await child.exited).toBe(1);
    expect(engine.heard).toEqual([]);
    await engine.close();
  });
});

describe(ranSync, () => {
  it("gives a command's output, errors and exit code", () => {
    expect(
      ranSync(
        (streams) =>
          spawnSync("sh", ["-c", "cat; echo oops >&2; exit 3"], {
            input: streams.input,
            stdio: [...streams.stdio],
          }),
        {
          input: Buffer.from("hi"),
          output: true,
        },
      ),
    ).toEqual({
      code: 3,
      stderr: "oops\n",
      stdout: Buffer.from("hi"),
      timedOut: false,
    });
  });

  it("says a command ran out of time", () => {
    const { timedOut } = ranSync(
      (streams) =>
        spawnSync("sleep", ["60"], {
          stdio: [...streams.stdio],
          timeout: 1,
        }),
      { output: false },
    );

    expect(timedOut).toBe(true);
  });

  it("doesn't wait on a child the command leaves running", () => {
    const started = performance.now();

    const ran = ranSync(
      (streams) =>
        spawnSync("sh", ["-c", "sleep 5 & echo served >&2"], {
          input: streams.input,
          stdio: [...streams.stdio],
        }),
      { output: false },
    );

    expect(ran.code).toBe(0);
    expect(ran.stderr).toBe("served\n");
    expect(performance.now() - started).toBeLessThan(4000);
  });
});

describe(runCommandSync, () => {
  it("refuses a program it doesn't name", () => {
    expect(() =>
      runCommandSync(["sh", "-c", "true"], { output: true }),
    ).toThrow("the Electron runtime runs only the programs it names, not sh");
  });
});
