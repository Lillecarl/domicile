/**
 * Where C or C++ lexing stands: in code, a `//` comment, a block comment, a
 * string or character literal, or a raw string with its delimiter.
 */
export type Lexed =
  | { readonly in: "code" | "line" | "block" | '"' | "'" }
  | { readonly in: "raw"; readonly delimiter: string };

/**
 * Where lexing `text` from `from` ends, with line splices joined first.
 * `onCode` gets each character outside comments and literals, and a space
 * where a comment starts, as the compiler reads one.
 */
export const lexedTo = (
  text: string,
  from: Lexed,
  onCode?: (char: string) => void,
): Lexed => {
  const code = text.replace(/\\\n/gu, "");
  let state = from;
  for (let at = 0; at < code.length; at++) {
    const char = code[at];
    const next = code[at + 1];
    if (state.in === "line") {
      state = char === "\n" ? { in: "code" } : state;
    } else if (state.in === "block") {
      if (char === "*" && next === "/") {
        state = { in: "code" };
        at++;
      }
    } else if (state.in === '"' || state.in === "'") {
      if (char === "\\") {
        at++;
      } else if (char === state.in || char === "\n") {
        state = { in: "code" };
      }
    } else if (state.in === "raw") {
      const close = `)${state.delimiter}"`;
      if (code.startsWith(close, at)) {
        state = { in: "code" };
        at += close.length - 1;
      }
    } else if (char === "/" && next === "/") {
      state = { in: "line" };
      onCode?.(" ");
    } else if (char === "/" && next === "*") {
      state = { in: "block" };
      at++;
      onCode?.(" ");
    } else if (
      char === "'" &&
      /(?:^|[^\w.])\.?\d[\w.']*$/u.test(code.slice(0, at)) &&
      /^\w/u.test(next ?? "")
    ) {
      // A digit separator (`1'000`), inside a number: still code.
    } else if (char === '"' || char === "'") {
      const raw = /(?:^|[^\w])(?:u8|u|U|L)?R$/u.test(code.slice(0, at))
        ? /^"([^()\\\s"]{0,16})\(/u.exec(code.slice(at))
        : null;
      if (raw === null) {
        state = { in: char };
      } else {
        state = { delimiter: raw[1] ?? "", in: "raw" };
        at += raw[0].length - 1;
      }
    } else {
      onCode?.(char ?? "");
    }
  }
  return state;
};
