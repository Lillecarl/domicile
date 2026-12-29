import { describe, expect, it } from "bun:test";
import { inputGate } from "./input-gate.ts";

describe("inputGate", () => {
  it("holds what a script types until the page it loaded has drawn", () => {
    const { hear, say, said } = gate();
    hear(lifecycle("init"));
    hear(lifecycle("load"));
    say(key(1));
    say(key(2));
    expect(said).toStrictEqual([]);
    hear(lifecycle("firstPaint"));
    say(key(3));

    expect(said).toStrictEqual([key(1), key(2), key(3)]);
  });

  it("holds the pointer too, but nothing else", () => {
    const { hear, say, said } = gate();
    const click = { id: 1, method: "Input.dispatchMouseEvent", sessionId: "S" };
    const look = { id: 2, method: "Runtime.evaluate", sessionId: "S" };
    hear(lifecycle("init"));
    say(click);
    say(look);
    say({ id: 3, method: "Browser.getVersion" });

    expect(said).toStrictEqual([look, { id: 3, method: "Browser.getVersion" }]);
  });

  it("types at once in a page that was open already", () => {
    const { hear, say, said } = gate();
    hear(lifecycle("load"));
    say(key(1));

    expect(said).toStrictEqual([key(1)]);
  });

  it("types in one page while another draws", () => {
    const { hear, say, said } = gate();
    hear(attached("S2", "T2"));
    hear(lifecycle("init"));
    say(key(1, "S2"));

    expect(said).toStrictEqual([key(1, "S2")]);
  });

  it("waits for the page, not for a frame in it", () => {
    const { hear, say, said } = gate();
    hear(lifecycle("init", "a frame"));
    say(key(1));
    hear(lifecycle("init"));
    say(key(2));
    hear(lifecycle("firstPaint", "a frame"));

    expect(said).toStrictEqual([key(1)]);
  });

  it("gives up on a page that has nothing to draw", async () => {
    const { hear, say, said } = gate(1);
    hear(lifecycle("init"));
    say(key(1));
    await Bun.sleep(20);
    say(key(2));

    expect(said).toStrictEqual([key(1), key(2)]);
  });

  it("holds again when the page loads another", () => {
    const { hear, say, said } = gate();
    hear(lifecycle("init"));
    hear(lifecycle("firstPaint"));
    hear(lifecycle("init"));
    say(key(1));

    expect(said).toStrictEqual([]);
  });
});

/** A gate that knows a page `T`, as session `S`. */
const gate = (longest?: number) => {
  const said: object[] = [];
  const { hear, say } = inputGate((message) => {
    said.push(message);
  }, longest);
  hear(attached("S", "T"));
  return { hear, said, say };
};

const attached = (sessionId: string, targetId: string) => ({
  method: "Target.attachedToTarget",
  params: { sessionId, targetInfo: { targetId } },
});

const lifecycle = (name: string, frameId = "T") => ({
  method: "Page.lifecycleEvent",
  params: { frameId, name },
  sessionId: "S",
});

const key = (id: number, sessionId = "S") => ({
  id,
  method: "Input.dispatchKeyEvent",
  sessionId,
});
