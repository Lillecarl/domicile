import { describe, expect, it } from "bun:test";
import { keyboardFieldOf, wireScreenTyping } from "./screen-keyboard";
import { textFieldSchema } from "./system-wire-schemas";

describe("keyboardFieldOf", () => {
  it("names the purpose and each hint bit", () => {
    expect(
      keyboardFieldOf(
        textFieldSchema.parse({
          enabled: true,
          // hidden_text and sensitive_data
          hint: 0x40 | 0x80,
          purpose: 8,
          surrounding: { anchor: 3, cursor: 3, text: "abc" },
        }),
      ),
    ).toStrictEqual({
      enabled: true,
      hints: ["hidden_text", "sensitive_data"],
      purpose: "password",
      surrounding: { anchor: 3, cursor: 3, text: "abc" },
    });
  });

  it("reads no editor as a normal one with nothing around it", () => {
    expect(
      keyboardFieldOf(textFieldSchema.parse({ enabled: false })),
    ).toStrictEqual({
      enabled: false,
      hints: [],
      purpose: "normal",
      surrounding: undefined,
    });
  });

  it("throws on a purpose text-input-v3 does not name", () => {
    expect(() =>
      keyboardFieldOf(textFieldSchema.parse({ enabled: true, purpose: 99 })),
    ).toThrow("text-input-v3 names no content purpose 99");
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
