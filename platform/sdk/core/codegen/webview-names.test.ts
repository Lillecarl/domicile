import { describe, expect, it } from "bun:test";

import type { WebViewNames } from "./webview-names";
import { cppNames, mojomNames } from "./webview-names";

const DIALOGS: WebViewNames = {
  about: "The dialogs a page opens.",
  docs: { alert: "One button." },
  list: "WEBVIEW_DIALOG_TYPES",
  mojom: "WebViewDialogType",
  names: ["alert", "beforeunload"],
};

const GONE: WebViewNames = {
  about: "Why a renderer went away.",
  list: "WEBVIEW_RENDER_PROCESS_GONE_REASONS",
  mojom: "WebViewRenderProcess",
  names: ["clean-exit"],
  unnamed: "kRunning",
};

describe("mojomNames", () => {
  it("numbers each list's names in order, under their docs", () => {
    const mojom = mojomNames([DIALOGS], ["The header."]);
    expect(mojom).toContain("module domicile.mojom;");
    expect(mojom).toContain(
      "enum WebViewDialogType {\n  // One button.\n  kAlert,\n  kBeforeunload,\n};",
    );
    expect(mojom).toContain("`WEBVIEW_DIALOG_TYPES` in the SDK's");
  });

  it("puts an unnamed enumerator first", () => {
    expect(mojomNames([GONE], [])).toContain(
      "enum WebViewRenderProcess {\n  kRunning,\n  kCleanExit,\n};",
    );
  });

  it("refuses two names that are one enumerator", () => {
    expect(() =>
      mojomNames([{ ...DIALOGS, docs: {}, names: ["a-b", "aB"] }], []),
    ).toThrow("one enumerator");
  });

  it("refuses docs for a name the list does not have", () => {
    expect(() => mojomNames([{ ...DIALOGS, docs: { gone: "?" } }], [])).toThrow(
      "no gone to document",
    );
  });
});

describe("cppNames", () => {
  const header = cppNames([DIALOGS, GONE], ["The header."]);

  it("names each enumerator, and the unnamed one as empty", () => {
    expect(header).toContain(
      'template <typename Enum>\nconst char* WebViewDialogTypeName(Enum value) {\n  switch (value) {\n    case Enum::kAlert:\n      return "alert";\n    case Enum::kBeforeunload:\n      return "beforeunload";\n  }\n  NOTREACHED();\n}',
    );
    expect(header).toContain('    case Enum::kRunning:\n      return "";');
  });

  it("reads each name back, and nothing for the unnamed one", () => {
    expect(header).toContain(
      'std::optional<Enum> WebViewRenderProcessNamed(std::string_view name) {\n  if (name == "clean-exit") {\n    return Enum::kCleanExit;\n  }\n  return std::nullopt;\n}',
    );
    expect(header).not.toContain("return Enum::kRunning;");
  });

  it("is a guarded header in namespace domicile", () => {
    expect(header).toContain(
      "#ifndef COMPONENTS_DOMICILE_COMMON_WEB_VIEW_NAMES_H_",
    );
    expect(header).toContain("namespace domicile {");
    expect(
      header.endsWith(
        "#endif  // COMPONENTS_DOMICILE_COMMON_WEB_VIEW_NAMES_H_\n",
      ),
    ).toBe(true);
  });
});
