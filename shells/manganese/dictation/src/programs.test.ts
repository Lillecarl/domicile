import { describe, expect, it } from "bun:test";
import { Ok } from "@cprussin/option-result";
import type { Subprocess, SystemError } from "@domicile-desktop/sdk/system";
import type { Speech } from "./programs";
import { downloadModel, recordSpeech } from "./programs";

const bytes = (text: string) =>
  new ReadableStream<Uint8Array>({
    start: (controller) => {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });

/** A desk whose program says `stdout` and `stderr`, and exits with `code`. */
const desk = (stdout: string, code = 0, stderr = "") => {
  const did: unknown[] = [];
  return {
    did,
    domicile: {
      processes: {
        spawn: (argv: readonly string[], options?: { stdin?: boolean }) => {
          did.push([argv, options]);
          const process: Subprocess = {
            closeStdin: () => did.push("closed"),
            exited: Promise.resolve(Ok({ code, signal: undefined })),
            kill: () => did.push("killed"),
            stderr: bytes(stderr),
            stdout: bytes(stdout),
            write: (data) => did.push(data),
          };
          return Promise.resolve(Ok<Subprocess, SystemError>(process));
        },
      },
    },
  };
};

describe(recordSpeech, () => {
  it("hears each line, and stops and cancels over stdin", async () => {
    const { did, domicile } = desk(
      '{"kind":"listening"}\n{"kind":"text","text":"Hi."}\n',
    );
    const said: Speech[] = [];
    const recording = recordSpeech(domicile, [], (speech) => said.push(speech));
    recording.stop();
    recording.cancel();
    await recording.ended;
    expect(said).toEqual([
      { kind: "listening" },
      { kind: "text", text: "Hi." },
    ]);
    expect(did).toEqual([
      [["domicile-transcribe"], { stdin: true }],
      "stop\n",
      "closed",
    ]);
  });

  it("runs the program it is given, each argument whole", async () => {
    const { did, domicile } = desk("");
    const program = ["my-speech", "--model", "small en"];
    const recording = recordSpeech(domicile, program, () => undefined);
    recording.cancel();
    await recording.ended;
    expect(did).toEqual([[program, { stdin: true }], "closed"]);
  });

  it.each([
    ["text", '{"kind":"listening"}\n{"kind":"text","text":""}\n'],
    ["not_downloaded", '{"kind":"not_downloaded","bytes":100}\n'],
  ])("ends well after a %s line", async (_, stdout) => {
    const recording = recordSpeech(desk(stdout).domicile, [], () => undefined);
    await expect(recording.ended).resolves.toBeUndefined();
  });

  it("rejects a run that ends without saying what it heard", async () => {
    const { domicile } = desk('{"kind":"listening"}\n');
    const recording = recordSpeech(domicile, ["my-speech"], () => undefined);
    await expect(recording.ended).rejects.toThrow(
      "my-speech ended without saying what it heard",
    );
  });

  it("rejects naming the program, with what it complained of", async () => {
    const { domicile } = desk("", 1, "parec did not start\n");
    const recording = recordSpeech(domicile, ["my-speech"], () => undefined);
    await expect(recording.ended).rejects.toThrow(
      "my-speech failed: parec did not start",
    );
  });
});

describe(downloadModel, () => {
  it("hears how far it is", async () => {
    const { domicile } = desk('{"held":40,"bytes":100}\n');
    const heard: number[] = [];
    await downloadModel(domicile, ({ held }) => heard.push(held)).ended;
    expect(heard).toEqual([40]);
  });
});
