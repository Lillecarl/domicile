/**
 * The addresses CSS loads, read by CSS Syntax Level 3's tokenizer, so an
 * escape (`u\72l(`, `\2f\2f evil.com`), a comment or a case change reads as
 * the browser reads it: each `url(…)`, each string in a function that loads
 * one (`url("…")`, `src()`, `image-set()`, `image()`), and the string an
 * `@import` names. A load whose address the text doesn't pin (a bad `url(`,
 * a `var()` or `env()` in a loading function, an `attr()` typed as a URL,
 * a string or a loading function the text leaves open, as in
 * `"url(" + host`) is `unpinned`.
 */

/** A load's address, decoded, at its offset in the text. */
export type CssLoad = { readonly at: number; readonly address: string };

/** What CSS text loads. */
export type CssLoads = {
  readonly loads: readonly CssLoad[];
  /**
   * The offsets of loads whose address the text doesn't pin: `open` where
   * the text ends or breaks first (a bad `url(`, a loading function left
   * open), `substituted` where the page fills it in (`var()`, `env()`, an
   * `attr()` typed as a URL).
   */
  readonly unpinned: readonly {
    readonly at: number;
    readonly cause: "open" | "substituted";
  }[];
};

/** Functions whose strings are addresses they load. */
const LOADING = new Set([
  "-webkit-image-set",
  "image",
  "image-set",
  "src",
  "url",
]);
/** Functions whose value the CSS text doesn't hold. */
const SUBSTITUTED = new Set(["attr", "env", "var"]);

type Token =
  | { readonly type: "url"; readonly at: number; readonly value: string }
  | { readonly type: "bad-url"; readonly at: number }
  | { readonly type: "function"; readonly at: number; readonly name: string }
  | { readonly type: "at-keyword"; readonly at: number; readonly name: string }
  | {
      readonly type: "string";
      readonly at: number;
      readonly value: string;
    }
  | { readonly type: "bad-string"; readonly at: number }
  | { readonly type: "open" | "close"; readonly at: number }
  | { readonly type: "space"; readonly at: number }
  | { readonly type: "ident"; readonly at: number; readonly name: string }
  | { readonly type: "other"; readonly at: number };

const isHex = (c: string | undefined): boolean =>
  c !== undefined && /^[0-9A-Fa-f]$/u.test(c);
/**
 * What stands for a part built at run time, in CSS written in a script's
 * template (`url(//evil.com/${x})`): a delimiter of its own, never part of
 * a name, kept as written in an address.
 */
export const HOLE = "\uE000";

const isNameStart = (c: string | undefined): boolean =>
  c !== undefined &&
  c !== HOLE &&
  (/^[A-Za-z_]$/u.test(c) || c.charCodeAt(0) >= 0x80);
const isName = (c: string | undefined): boolean =>
  c !== undefined && (isNameStart(c) || /^[0-9-]$/u.test(c));
const isSpace = (c: string | undefined): boolean =>
  c === " " || c === "\t" || c === "\n";
const isDigit = (c: string | undefined): boolean =>
  c !== undefined && /^[0-9]$/u.test(c);
/** Characters a `url(` written without quotes can't hold. */
const isNonPrintable = (c: string): boolean => {
  const code = c.charCodeAt(0);
  return (
    code <= 8 || code === 0xb || (code >= 0xe && code <= 0x1f) || code === 0x7f
  );
};

/** The tokens of `css`, with offsets into the text after preprocessing. */
const tokens = (css: string): Token[] => {
  // Preprocessing keeps lengths but for `\r\n`: read offsets as close enough.
  const text = css
    .replace(/\r\n?|\f/gu, "\n")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: CSS reads NUL as U+FFFD.
    .replace(/\u0000/gu, "\uFFFD");
  const out: Token[] = [];
  let at = 0;
  const validEscape = (index: number): boolean =>
    text[index] === "\\" && text[index + 1] !== "\n" && index + 1 < text.length;
  const startsIdentifier = (index: number): boolean => {
    const c = text[index];
    if (c === "-") {
      return (
        isNameStart(text[index + 1]) ||
        text[index + 1] === "-" ||
        validEscape(index + 1)
      );
    }
    return isNameStart(c) || validEscape(index);
  };
  const startsNumber = (index: number): boolean => {
    const c = text[index];
    if (c === "+" || c === "-") {
      return (
        isDigit(text[index + 1]) ||
        (text[index + 1] === "." && isDigit(text[index + 2]))
      );
    }
    return c === "." ? isDigit(text[index + 1]) : isDigit(c);
  };
  /** An escape's character, from just after its backslash. */
  const escaped = (): string => {
    if (at >= text.length) {
      return "\uFFFD";
    }
    if (isHex(text[at])) {
      let hex = "";
      while (hex.length < 6 && isHex(text[at])) {
        hex += text[at];
        at += 1;
      }
      if (isSpace(text[at])) {
        at += 1;
      }
      const code = Number.parseInt(hex, 16);
      return code === 0 ||
        code > 0x10_ff_ff ||
        (code >= 0xd8_00 && code <= 0xdf_ff)
        ? "\uFFFD"
        : String.fromCodePoint(code);
    }
    const c = String.fromCodePoint(text.codePointAt(at) ?? 0xff_fd);
    at += c.length;
    return c;
  };
  const name = (): string => {
    let result = "";
    for (;;) {
      const c = text[at];
      if (isName(c)) {
        result += c;
        at += 1;
      } else if (validEscape(at)) {
        at += 1;
        result += escaped();
      } else {
        return result;
      }
    }
  };
  const string = (quote: string, start: number): Token => {
    let value = "";
    for (;;) {
      const c = text[at];
      if (c === undefined) {
        // The browser closes it here; what follows is built elsewhere.
        return { at: start, type: "string", value: value + HOLE };
      }
      at += 1;
      if (c === quote) {
        return { at: start, type: "string", value };
      } else if (c === "\n") {
        at -= 1;
        return { at: start, type: "bad-string" };
      } else if (c === "\\") {
        if (at >= text.length) {
          continue;
        } else if (text[at] === "\n") {
          at += 1;
        } else {
          value += escaped();
        }
      } else {
        value += c;
      }
    }
  };
  const badUrl = (start: number): Token => {
    for (;;) {
      const c = text[at];
      if (c === undefined) {
        return { at: start, type: "bad-url" };
      }
      at += 1;
      if (c === ")") {
        return { at: start, type: "bad-url" };
      } else if (validEscape(at - 1)) {
        escaped();
      }
    }
  };
  const url = (start: number): Token => {
    let value = "";
    while (isSpace(text[at])) {
      at += 1;
    }
    for (;;) {
      const c = text[at];
      if (c === undefined) {
        // The browser closes it here; what follows is built elsewhere.
        return { at: start, type: "url", value: value + HOLE };
      }
      at += 1;
      if (c === ")") {
        return { at: start, type: "url", value };
      } else if (isSpace(c)) {
        while (isSpace(text[at])) {
          at += 1;
        }
        if (text[at] === ")") {
          at += 1;
          return { at: start, type: "url", value };
        }
        return text[at] === undefined
          ? { at: start, type: "url", value: value + HOLE }
          : badUrl(start);
      } else if (c === '"' || c === "'" || c === "(" || isNonPrintable(c)) {
        return badUrl(start);
      } else if (c === "\\") {
        if (validEscape(at - 1)) {
          value += escaped();
        } else {
          return badUrl(start);
        }
      } else {
        value += c;
      }
    }
  };
  while (at < text.length) {
    const start = at;
    const c = text[at] ?? "";
    if (c === "/" && text[at + 1] === "*") {
      const end = text.indexOf("*/", at + 2);
      at = end === -1 ? text.length : end + 2;
      continue;
    } else if (isSpace(c)) {
      while (isSpace(text[at])) {
        at += 1;
      }
      out.push({ at: start, type: "space" });
    } else if (c === '"' || c === "'") {
      at += 1;
      out.push(string(c, start));
    } else if (startsNumber(at)) {
      at += 1;
      while (isDigit(text[at]) || text[at] === ".") {
        at += 1;
      }
      if (
        (text[at] === "e" || text[at] === "E") &&
        (isDigit(text[at + 1]) ||
          ((text[at + 1] === "+" || text[at + 1] === "-") &&
            isDigit(text[at + 2])))
      ) {
        at += 2;
        while (isDigit(text[at])) {
          at += 1;
        }
      }
      if (startsIdentifier(at)) {
        name();
      }
      out.push({ at: start, type: "other" });
    } else if (startsIdentifier(at)) {
      const ident = name();
      if (text[at] === "(") {
        at += 1;
        if (ident.toLowerCase() === "url") {
          let ahead = at;
          while (isSpace(text[ahead])) {
            ahead += 1;
          }
          if (text[ahead] === '"' || text[ahead] === "'") {
            out.push({ at: start, name: "url", type: "function" });
          } else {
            out.push(url(start));
          }
        } else {
          out.push({ at: start, name: ident.toLowerCase(), type: "function" });
        }
      } else {
        out.push({ at: start, name: ident.toLowerCase(), type: "ident" });
      }
    } else if (c === "@" && startsIdentifier(at + 1)) {
      at += 1;
      out.push({ at: start, name: name().toLowerCase(), type: "at-keyword" });
    } else if (c === "(" || c === "[" || c === "{") {
      at += 1;
      out.push({ at: start, type: "open" });
    } else if (c === ")" || c === "]" || c === "}") {
      at += 1;
      out.push({ at: start, type: "close" });
    } else if (c === "\\") {
      // A backslash that starts no escape: a delimiter.
      at += 1;
      out.push({ at: start, type: "other" });
    } else {
      at += String.fromCodePoint(text.codePointAt(at) ?? 0).length;
      out.push({ at: start, type: "other" });
    }
  }
  return out;
};

/**
 * What `css` loads: see the module's comment. With `everyString`, each
 * string counts as an address too, for a reader that sees one line at a time
 * (`url(` on one line, its string on the next).
 */
export const cssLoads = (css: string, everyString = false): CssLoads => {
  const loads: CssLoad[] = [];
  const unpinned: { at: number; cause: "open" | "substituted" }[] = [];
  const add = (at: number, cause: "open" | "substituted") => {
    unpinned.push({ at, cause });
  };
  // Each open block or function: whether it loads its strings.
  const open: boolean[] = [];
  // The depth of each open `attr(`.
  const attrs: number[] = [];
  // An `@import` waiting for what it names.
  let importing: number | undefined;
  for (const token of tokens(css)) {
    const loading = open.at(-1) === true;
    if (importing !== undefined && token.type !== "space") {
      if (token.type === "string") {
        loads.push({ address: token.value, at: token.at });
      } else if (token.type === "bad-string") {
        add(token.at, "open");
      }
      importing = undefined;
    }
    switch (token.type) {
      case "url":
        loads.push({ address: token.value, at: token.at });
        break;
      case "bad-url":
        add(token.at, "open");
        break;
      case "function":
        if (SUBSTITUTED.has(token.name) && open.includes(true)) {
          add(token.at, "substituted");
        } else if (token.name === "type" && attrs.length > 0) {
          // `attr(data-u type(<url>))`: an address read from the page.
          add(token.at, "substituted");
        }
        if (token.name === "attr") {
          attrs.push(open.length);
        }
        open.push(
          LOADING.has(token.name) || (loading && token.name !== "type"),
        );
        break;
      case "ident":
        if (
          attrs.length > 0 &&
          (token.name === "url" || token.name === "uri")
        ) {
          // `attr(data-u url)`, the older spelling.
          add(token.at, "substituted");
        }
        break;
      case "open":
        open.push(false);
        break;
      case "close":
        open.pop();
        if (attrs.at(-1) === open.length) {
          attrs.pop();
        }
        break;
      case "string":
        if (loading || everyString) {
          loads.push({ address: token.value, at: token.at });
        }
        break;
      case "bad-string":
        if (loading) {
          add(token.at, "open");
        }
        break;
      case "at-keyword":
        if (token.name === "import") {
          importing = token.at;
        }
        break;
      default:
        break;
    }
  }
  if (importing !== undefined) {
    add(importing, "open");
  }
  if (open.includes(true)) {
    // A loading function left open: its address is built elsewhere.
    add(css.length, "open");
  }
  return { loads, unpinned };
};
