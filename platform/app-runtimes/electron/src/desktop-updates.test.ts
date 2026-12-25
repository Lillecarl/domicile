import { describe, expect, it } from "bun:test";

import { followDesktopUpdates, hearDesktopUpdates } from "./desktop-updates.ts";

const lines = (...messages: readonly unknown[]) =>
  new Blob(messages.map((message) => `${JSON.stringify(message)}\n`)).stream();

describe(hearDesktopUpdates, () => {
  it("goes on past a listener that throws, for displays and status", async () => {
    const failure = new Error("the app's listener failed");
    const thrown: unknown[] = [];
    const heard: unknown[] = [];

    await hearDesktopUpdates(
      lines(
        { displays: [], type: "display_list" },
        { status: { locked: true }, type: "status" },
        { status: { locked: false }, type: "status" },
      ),
      {
        displays: [
          () => {
            throw failure;
          },
          (listed) => heard.push(listed),
        ],
        statuses: [
          (status) => {
            heard.push(status);
            throw failure;
          },
        ],
      },
      (error) => thrown.push(error),
    );

    expect(heard).toEqual([[], { locked: true }, { locked: false }]);
    expect(thrown).toEqual([failure, failure, failure]);
  });
});

describe(followDesktopUpdates, () => {
  /** Follows `outputs` in turn, until they run out: what it heard and waited. */
  const follow = async (
    ...outputs: readonly ReturnType<typeof lines>[]
  ): Promise<{ heard: unknown[]; waited: number[] }> => {
    const left = [...outputs];
    const heard: unknown[] = [];
    const waited: number[] = [];
    await new Promise<void>((resolve, reject) => {
      followDesktopUpdates(
        () => left.shift() ?? lines(),
        { displays: [], statuses: [(status) => heard.push(status)] },
        (milliseconds) => {
          waited.push(milliseconds);
          return left.length === 0
            ? new Promise(() => {
                resolve();
              })
            : Promise.resolve();
        },
      ).catch(reject);
    });
    return { heard, waited };
  };

  it("hears the desktop again after its compositor restarts", async () => {
    const { heard } = await follow(
      lines({ status: { locked: false }, type: "status" }),
      lines({ status: { locked: true }, type: "status" }),
    );

    expect(heard).toEqual([{ locked: false }, { locked: true }]);
  });

  it("asks less often while nothing answers", async () => {
    const answer = { status: { locked: false }, type: "status" };
    const { waited } = await follow(
      lines(answer),
      lines(),
      lines(),
      lines(answer),
    );

    expect(waited).toEqual([1000, 2000, 4000, 1000]);
  });
});
