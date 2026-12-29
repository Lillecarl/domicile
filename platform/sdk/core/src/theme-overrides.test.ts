import { describe, expect, it } from "bun:test";
import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";

import type { ThemeOverrides } from "./options";
import type { DbusBody, DbusSignal, Listening, SystemError } from "./system";
import { Listened, SystemErrorKind } from "./system";
import { currentThemeOverrides, watchThemeOverrides } from "./theme-overrides";

const NAMESPACE = "com.domicile_desktop.appearance";

/** `ReadAll`'s answer for a config whose `theme` option is `json`. */
const readAll = (json: string): Result<DbusBody, SystemError> =>
  Ok({
    body: [
      { [NAMESPACE]: { "theme-overrides": { signature: "s", value: json } } },
    ],
    signature: "a{sa{sv}}",
  });

/** A desktop that answers `ReadAll` with `answer` and sends `signals`. */
const desktop = (
  answer: Result<DbusBody, SystemError>,
  signals: readonly DbusSignal[] = [],
) => ({
  dbus: {
    call: () => Promise.resolve(answer),
    match: () =>
      Promise.resolve(
        Ok<Listening<Listened<DbusSignal>>, SystemError>({
          ended: new Promise(() => {
            /* never ends on its own */
          }),
          items: new ReadableStream<Listened<DbusSignal>>({
            start: (controller) => {
              for (const signal of signals) {
                controller.enqueue(Listened.Heard(signal));
              }
            },
          }),
          stop: () => undefined,
        }),
      ),
  },
});

const changed = (
  namespace: string,
  key: string,
  value: string,
): DbusSignal => ({
  body: [namespace, key, { signature: "s", value }],
  interface: "org.freedesktop.impl.portal.Settings",
  member: "SettingChanged",
  path: "/org/freedesktop/portal/desktop",
  sender: ":1.7",
  signature: "ssv",
});

describe("currentThemeOverrides", () => {
  it("reads the config's token overrides", async () => {
    expect(
      await currentThemeOverrides(
        desktop(readAll('{"colors":{"background":{"_light":"#fff"}}}')),
      ),
    ).toStrictEqual(Ok({ colors: { background: { _light: "#fff" } } }));
  });

  it("reads none from a shell whose theme option is something else", async () => {
    expect(
      await currentThemeOverrides(desktop(readAll('"nord"'))),
    ).toStrictEqual(Ok({}));
  });

  it("fails when the portal does", async () => {
    const failure = { kind: SystemErrorKind.Dbus, message: "no portal" };
    expect(await currentThemeOverrides(desktop(Err(failure)))).toStrictEqual(
      Err(failure),
    );
  });
});

describe("watchThemeOverrides", () => {
  it("reads the overrides, then takes each change from its signal", async () => {
    const heard: Result<ThemeOverrides, SystemError>[] = [];
    const done = Promise.withResolvers<void>();
    watchThemeOverrides(
      desktop(readAll("{}"), [
        changed("org.gnome.desktop.interface", "icon-theme", "Adwaita"),
        changed(NAMESPACE, "theme-overrides", '{"radii":{"md":"0"}}'),
      ]),
      (theme) => {
        heard.push(theme);
        if (heard.length === 2) {
          done.resolve();
        }
      },
    );
    await done.promise;
    expect(heard).toStrictEqual([Ok({}), Ok({ radii: { md: "0" } })]);
  });
});
