import { afterEach, describe, expect, it } from "bun:test";
import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import { logger } from "@domicile-desktop/sdk/logger";
import type { DbusBody, SystemError } from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";

import { token } from "../../styled-system/tokens";
import { applyThemeOverrides } from "./appearance";
import { followThemeOverrides } from "./theme-overrides";

/** A portal that answers `ReadAll` with `answer` and refuses a watch. */
const portal = (answer: Result<DbusBody, SystemError>) => ({
  dbus: {
    call: () => Promise.resolve(answer),
    match: () =>
      Promise.resolve(
        Err<never, SystemError>({
          kind: SystemErrorKind.Dbus,
          message: "no watch",
        }),
      ),
  },
});

/** The overrides on the page, as CSS. */
const overridesCss = () =>
  Array.from(
    document.head.querySelector<HTMLStyleElement>("style[data-theme-overrides]")
      ?.sheet?.cssRules ?? [],
    (rule) => rule.cssText,
  ).join("\n");

/** A logger that keeps the errors it is given. */
const errorLog = () => {
  const errors: unknown[][] = [];
  const log = logger("portals", {
    debug: () => undefined,
    error: (...said: unknown[]) => {
      errors.push(said);
    },
    info: () => undefined,
    warn: () => undefined,
  });
  return { errors, log };
};

describe("followThemeOverrides", () => {
  afterEach(() => {
    applyThemeOverrides({}, { token });
  });

  it("has applied the shell's overrides once it resolves, without those of tokens only the shell has", async () => {
    await followThemeOverrides(
      portal(
        Ok({
          body: [
            {
              "com.domicile_desktop.appearance": {
                "theme-overrides": {
                  signature: "s",
                  value: JSON.stringify({
                    colors: { background: "#102030", onlyTheShells: "#405060" },
                  }),
                },
              },
            },
          ],
          signature: "a{sa{sv}}",
        }),
      ),
      { log: errorLog().log, token },
    );

    expect(overridesCss()).toContain("#102030");
    expect(overridesCss()).not.toContain("#405060");
  });

  it("logs a read that fails, and still resolves, so the app opens in the stock look", async () => {
    const { errors, log } = errorLog();

    await followThemeOverrides(
      portal(Err({ kind: SystemErrorKind.Dbus, message: "no portal" })),
      { log, token },
    );

    expect(overridesCss()).toBe("");
    expect(JSON.stringify(errors)).toContain("no portal");
  });
});
