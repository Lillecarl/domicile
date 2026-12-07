import { describe, expect, it } from "bun:test";
import { keyboardFieldOf, wireScreenTyping } from "./screen-keyboard";

describe("keyboardFieldOf", () => {
  it("names the purpose and each hint bit", () => {
    expect(
      keyboardFieldOf({
        enabled: true,
        // hidden_text and sensitive_data
        hint: 0x40 | 0x80,
        purpose: 8,
        surrounding: { anchor: 3, cursor: 3, text: "abc" },
      }),
    ).toStrictEqual({
      enabled: true,
      hints: ["hidden_text", "sensitive_data"],
      purpose: "password",
      surrounding: { anchor: 3, cursor: 3, text: "abc" },
    });
  });

  it("reads no editor as a normal one with nothing around it", () => {
    expect(keyboardFieldOf({ enabled: false })).toStrictEqual({
      enabled: false,
      hints: [],
      purpose: "normal",
      surrounding: undefined,
    });
  });

  it("reads a purpose newer than the SDK as normal", () => {
    expect(keyboardFieldOf({ enabled: true, purpose: 99 }).purpose).toBe(
      "normal",
    );
  });
});

describe("wireScreenTyping", () => {
  it("leaves out what was not typed and spells the preedit's cursor", () => {
    expect(
      wireScreenTyping({
        commit: "hi",
        preedit: { cursorBegin: 0, cursorEnd: 2, text: "ni" },
      }),
    ).toStrictEqual({
      commit: "hi",
      preedit: { cursor_begin: 0, cursor_end: 2, text: "ni" },
    });
  });
});
